// WebRTC相关辅助函数和配置

// 全局配置
const CONFIG = {
    CHUNK_SIZE: 16 * 1024, // 16KB chunks
    MAX_FILE_SIZE: 2 * 1024 * 1024 * 1024, // 2GB
    PEERJS_CONFIG: {
        host: '0.peerjs.com',
        port: 443,
        path: '/',
        secure: true,
        debug: 2,
        config: {
            iceServers: [
                { urls: 'stun:stun.l.google.com:19302' },
                { urls: 'stun:global.stun.twilio.com:3478' }
            ]
        }
    }
};

// 文件分片传输类
class FileTransfer {
    constructor(connection, file, onProgress) {
        this.connection = connection;
        this.file = file;
        this.onProgress = onProgress;
        this.fileId = this.generateFileId();
        this.chunkSize = CONFIG.CHUNK_SIZE;
        this.totalChunks = Math.ceil(file.size / this.chunkSize);
        this.sentChunks = 0;
        this.startTime = Date.now();
        this.paused = false;
    }

    generateFileId() {
        return Date.now() + '_' + Math.random().toString(36).substr(2, 9);
    }

    async send() {
        return new Promise(async (resolve, reject) => {
            try {
                // 发送文件元数据
                await this.sendMetadata();
                
                // 等待接收端确认
                await this.waitForAck();
                
                // 发送文件数据
                await this.sendFileData();
                
                // 发送结束标记
                await this.sendEndMarker();
                
                resolve({
                    fileId: this.fileId,
                    fileName: this.file.name,
                    fileSize: this.file.size,
                    duration: Date.now() - this.startTime
                });
                
            } catch (error) {
                reject(error);
            }
        });
    }

    async sendMetadata() {
        return new Promise((resolve, reject) => {
            const metadata = {
                type: 'file_metadata',
                fileId: this.fileId,
                name: this.file.name,
                size: this.file.size,
                type: this.file.type,
                totalChunks: this.totalChunks,
                timestamp: Date.now()
            };
            
            this.connection.send(JSON.stringify(metadata));
            resolve();
        });
    }

    waitForAck() {
        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                reject(new Error('等待确认超时'));
            }, 10000);
            
            const handler = (data) => {
                try {
                    const parsed = JSON.parse(data);
                    if (parsed.type === 'file_ack' && parsed.fileId === this.fileId) {
                        clearTimeout(timeout);
                        this.connection.off('data', handler);
                        resolve();
                    }
                } catch (error) {
                    // 忽略解析错误
                }
            };
            
            this.connection.on('data', handler);
        });
    }

    async sendFileData() {
        const reader = this.file.stream().getReader();
        let chunkIndex = 0;
        let bytesSent = 0;
        
        while (true) {
            if (this.paused) {
                await new Promise(resolve => setTimeout(resolve, 100));
                continue;
            }
            
            const { done, value } = await reader.read();
            if (done) break;
            
            // 转换ArrayBuffer为base64
            const base64Chunk = this.arrayBufferToBase64(value);
            
            // 发送文件块
            this.connection.send(JSON.stringify({
                type: 'file_chunk',
                fileId: this.fileId,
                chunkIndex: chunkIndex,
                data: base64Chunk,
                totalChunks: this.totalChunks,
                timestamp: Date.now()
            }));
            
            chunkIndex++;
            bytesSent += value.byteLength;
            this.sentChunks = chunkIndex;
            
            // 更新进度
            if (this.onProgress) {
                const progress = Math.round((bytesSent / this.file.size) * 100);
                const elapsed = Date.now() - this.startTime;
                const speed = bytesSent / (elapsed / 1000);
                
                this.onProgress({
                    fileId: this.fileId,
                    progress: progress,
                    bytesSent: bytesSent,
                    totalBytes: this.file.size,
                    speed: speed,
                    timeRemaining: this.calculateTimeRemaining(bytesSent, speed)
                });
            }
            
            // 限制发送速度，避免阻塞
            if (chunkIndex % 10 === 0) {
                await new Promise(resolve => setTimeout(resolve, 10));
            }
        }
        
        reader.releaseLock();
    }

    async sendEndMarker() {
        return new Promise((resolve) => {
            this.connection.send(JSON.stringify({
                type: 'file_end',
                fileId: this.fileId,
                timestamp: Date.now()
            }));
            resolve();
        });
    }

    pause() {
        this.paused = true;
    }

    resume() {
        this.paused = false;
    }

    cancel() {
        this.paused = true;
        this.connection.send(JSON.stringify({
            type: 'file_cancel',
            fileId: this.fileId
        }));
    }

    arrayBufferToBase64(buffer) {
        let binary = '';
        const bytes = new Uint8Array(buffer);
        for (let i = 0; i < bytes.byteLength; i++) {
            binary += String.fromCharCode(bytes[i]);
        }
        return btoa(binary);
    }

    calculateTimeRemaining(bytesSent, speed) {
        if (speed === 0) return Infinity;
        const remainingBytes = this.file.size - bytesSent;
        return remainingBytes / speed;
    }
}

// 文件接收类
class FileReceiver {
    constructor(fileId, metadata) {
        this.fileId = fileId;
        this.metadata = metadata;
        this.receivedChunks = 0;
        this.chunks = new Array(metadata.totalChunks);
        this.receivedSize = 0;
        this.startTime = Date.now();
        this.completed = false;
    }

    addChunk(chunkIndex, data) {
        if (this.chunks[chunkIndex]) {
            console.warn(`块 ${chunkIndex} 已接收`);
            return;
        }
        
        const chunk = this.base64ToArrayBuffer(data);
        this.chunks[chunkIndex] = chunk;
        this.receivedChunks++;
        this.receivedSize += chunk.byteLength;
        
        return {
            progress: Math.round((this.receivedChunks / this.metadata.totalChunks) * 100),
            receivedChunks: this.receivedChunks,
            totalChunks: this.metadata.totalChunks,
            receivedSize: this.receivedSize,
            totalSize: this.metadata.size
        };
    }

    isComplete() {
        return this.receivedChunks === this.metadata.totalChunks;
    }

    getFile() {
        if (!this.isComplete()) {
            throw new Error('文件尚未接收完成');
        }
        
        // 合并所有chunks
        const totalSize = this.chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
        const fileData = new Uint8Array(totalSize);
        let offset = 0;
        
        for (const chunk of this.chunks) {
            fileData.set(new Uint8Array(chunk), offset);
            offset += chunk.byteLength;
        }
        
        return new Blob([fileData], { type: this.metadata.type });
    }

    base64ToArrayBuffer(base64) {
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
        }
        return bytes.buffer;
    }

    getStats() {
        const duration = Date.now() - this.startTime;
        const speed = this.receivedSize / (duration / 1000);
        
        return {
            fileId: this.fileId,
            fileName: this.metadata.name,
            fileSize: this.metadata.size,
            receivedSize: this.receivedSize,
            duration: duration,
            speed: speed,
            isComplete: this.isComplete()
        };
    }
}

// 网络检测工具
class NetworkUtils {
    static async getLocalIP() {
        return new Promise((resolve) => {
            const pc = new RTCPeerConnection({ iceServers: [] });
            pc.createDataChannel('');
            pc.createOffer().then(offer => pc.setLocalDescription(offer));
            
            pc.onicecandidate = (ice) => {
                if (ice.candidate) {
                    const candidate = ice.candidate.candidate;
                    const ipMatch = candidate.match(/([0-9]{1,3}(\.[0-9]{1,3}){3})/);
                    if (ipMatch) {
                        pc.close();
                        resolve(ipMatch[1]);
                    }
                }
            };
            
            // 超时处理
            setTimeout(() => {
                pc.close();
                resolve('127.0.0.1');
            }, 1000);
        });
    }

    static async checkConnectivity() {
        try {
            const response = await fetch('https://api.ipify.org?format=json', {
                mode: 'no-cors'
            });
            return true;
        } catch (error) {
            return false;
        }
    }

    static getNetworkSpeed() {
        // 简化的网络速度检测
        return navigator.connection ? {
            downlink: navigator.connection.downlink,
            effectiveType: navigator.connection.effectiveType,
            rtt: navigator.connection.rtt,
            saveData: navigator.connection.saveData
        } : null;
    }
}

// PeerJS连接管理器
class PeerConnectionManager {
    constructor() {
        this.peer = null;
        this.connections = new Map();
        this.fileReceivers = new Map();
    }

    async initialize(peerId = null) {
        return new Promise((resolve, reject) => {
            try {
                this.peer = peerId 
                    ? new Peer(peerId, CONFIG.PEERJS_CONFIG)
                    : new Peer(CONFIG.PEERJS_CONFIG);
                
                this.peer.on('open', (id) => {
                    console.log('Peer连接成功，ID:', id);
                    resolve(id);
                });
                
                this.peer.on('connection', (conn) => {
                    this.handleNewConnection(conn);
                });
                
                this.peer.on('error', (err) => {
                    console.error('Peer错误:', err);
                    reject(err);
                });
                
            } catch (error) {
                reject(error);
            }
        });
    }

    handleNewConnection(conn) {
        console.log('新连接:', conn.peer);
        
        conn.on('open', () => {
            this.connections.set(conn.peer, conn);
            this.setupConnectionHandlers(conn);
        });
        
        conn.on('close', () => {
            this.connections.delete(conn.peer);
        });
        
        conn.on('error', (err) => {
            console.error('连接错误:', err);
        });
    }

    setupConnectionHandlers(conn) {
        conn.on('data', (data) => {
            try {
                const parsed = JSON.parse(data);
                this.handleConnectionData(conn, parsed);
            } catch (error) {
                // 可能是二进制数据
                this.handleBinaryData(conn, data);
            }
        });
    }

    handleConnectionData(conn, data) {
        switch (data.type) {
            case 'file_metadata':
                this.handleFileMetadata(conn, data);
                break;
            case 'file_chunk':
                this.handleFileChunk(conn, data);
                break;
            case 'file_end':
                this.handleFileEnd(conn, data);
                break;
            case 'file_cancel':
                this.handleFileCancel(conn, data);
                break;
        }
    }

    handleFileMetadata(conn, metadata) {
        const fileReceiver = new FileReceiver(metadata.fileId, metadata);
        this.fileReceivers.set(metadata.fileId, fileReceiver);
        
        // 发送确认
        conn.send(JSON.stringify({
            type: 'file_ack',
            fileId: metadata.fileId,
            status: 'ready',
            timestamp: Date.now()
        }));
    }

    handleFileChunk(conn, chunkData) {
        const fileReceiver = this.fileReceivers.get(chunkData.fileId);
        if (!fileReceiver) {
            console.error('找不到文件接收器:', chunkData.fileId);
            return;
        }
        
        const progress = fileReceiver.addChunk(chunkData.chunkIndex, chunkData.data);
        
        // 每10%进度发送一次更新
        if (progress.progress % 10 === 0 || fileReceiver.isComplete()) {
            conn.send(JSON.stringify({
                type: 'file_progress',
                fileId: chunkData.fileId,
                ...progress,
                timestamp: Date.now()
            }));
        }
    }

    handleFileEnd(conn, endData) {
        const fileReceiver = this.fileReceivers.get(endData.fileId);
        if (!fileReceiver || !fileReceiver.isComplete()) {
            console.error('文件不完整:', endData.fileId);
            return;
        }
        
        const file = fileReceiver.getFile();
        const stats = fileReceiver.getStats();
        
        // 发送接收完成确认
        conn.send(JSON.stringify({
            type: 'file_received',
            fileId: endData.fileId,
            status: 'success',
            ...stats,
            timestamp: Date.now()
        }));
        
        // 触发文件接收完成事件
        this.emitFileReceived(fileReceiver.metadata, file, stats);
        
        // 清理
        this.fileReceivers.delete(endData.fileId);
    }

    handleFileCancel(conn, cancelData) {
        this.fileReceivers.delete(cancelData.fileId);
        
        conn.send(JSON.stringify({
            type: 'file_cancelled',
            fileId: cancelData.fileId,
            timestamp: Date.now()
        }));
    }

    handleBinaryData(conn, data) {
        // 处理二进制数据（备用方案）
        console.log('收到二进制数据:', data.byteLength || data.length);
    }

    emitFileReceived(metadata, file, stats) {
        // 创建自定义事件
        const event = new CustomEvent('fileReceived', {
            detail: {
                metadata: metadata,
                file: file,
                stats: stats,
                url: URL.createObjectURL(file)
            }
        });
        
        window.dispatchEvent(event);
    }

    connectToPeer(peerId) {
        return new Promise((resolve, reject) => {
            try {
                const conn = this.peer.connect(peerId, {
                    reliable: true,
                    serialization: 'json'
                });
                
                conn.on('open', () => {
                    this.connections.set(peerId, conn);
                    this.setupConnectionHandlers(conn);
                    resolve(conn);
                });
                
                conn.on('error', (err) => {
                    reject(err);
                });
                
            } catch (error) {
                reject(error);
            }
        });
    }

    sendFile(conn, file, onProgress) {
        const transfer = new FileTransfer(conn, file, onProgress);
        return transfer.send();
    }

    disconnect() {
        if (this.peer) {
            this.peer.destroy();
            this.peer = null;
        }
        
        this.connections.clear();
        this.fileReceivers.clear();
    }
}

// 导出到全局
window.FileTransfer = FileTransfer;
window.FileReceiver = FileReceiver;
window.NetworkUtils = NetworkUtils;
window.PeerConnectionManager = PeerConnectionManager;