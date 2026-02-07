// 主应用逻辑
class FileTransferApp {
    constructor() {
        this.mode = null; // 'sender' or 'receiver'
        this.peer = null;
        this.connection = null;
        this.peerId = null;
        this.connectedPeers = new Map();
        this.filesToSend = new Map();
        this.receivedFiles = new Map();
        this.fileQueue = [];
        this.isSending = false;
        this.currentTransfer = null;
        
        this.init();
    }

    async init() {
        this.bindEvents();
        this.updateNetworkInfo();
        
        // 设置Toastr通知
        toastr.options = {
            positionClass: 'toast-top-right',
            progressBar: true,
            timeOut: 3000,
            closeButton: true,
            newestOnTop: true
        };
    }

    bindEvents() {
        // 文件选择
        document.getElementById('fileInput').addEventListener('change', (e) => {
            this.handleFileSelection(e.target.files);
        });

        // 拖放文件
        const dropArea = document.getElementById('dropArea');
        
        ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
            dropArea.addEventListener(eventName, (e) => {
                e.preventDefault();
                e.stopPropagation();
            }, false);
        });

        dropArea.addEventListener('dragover', () => {
            dropArea.classList.add('dragover');
        });

        dropArea.addEventListener('dragleave', () => {
            dropArea.classList.remove('dragover');
        });

        dropArea.addEventListener('drop', (e) => {
            dropArea.classList.remove('dragover');
            this.handleFileSelection(e.dataTransfer.files);
        });

        // 二维码扫描
        this.initQRScanner();
    }

    async updateNetworkInfo() {
        try {
            const response = await fetch('https://api.ipify.org?format=json');
            const data = await response.json();
            document.getElementById('currentIP').textContent = data.ip;
        } catch (error) {
            console.error('获取IP失败:', error);
            document.getElementById('currentIP').textContent = '获取失败';
        }
    }

    selectMode(mode) {
        this.mode = mode;
        
        document.getElementById('modeSelector').classList.add('hidden');
        
        if (mode === 'receiver') {
            document.getElementById('receiverContainer').classList.remove('hidden');
            this.startAsReceiver();
        } else {
            document.getElementById('senderContainer').classList.remove('hidden');
            this.startAsSender();
        }
    }

    async startAsReceiver() {
        try {
            // 生成唯一的Peer ID
            this.peerId = this.generatePeerId();
            document.getElementById('connectionId').textContent = this.peerId;
            
            // 生成二维码
            this.generateQRCode(this.peerId);
            
            // 初始化Peer
            this.peer = new Peer(this.peerId, {
                host: '0.peerjs.com',
                port: 443,
                path: '/',
                secure: true,
                debug: 2
            });

            this.peer.on('open', (id) => {
                console.log('接收端已连接，ID:', id);
                this.updateReceiverStatus('等待连接...', 'fas fa-wifi', 'pending');
                toastr.success('接收端已准备就绪');
            });

            this.peer.on('connection', (conn) => {
                this.handleIncomingConnection(conn);
            });

            this.peer.on('error', (err) => {
                console.error('Peer连接错误:', err);
                toastr.error('连接错误: ' + err.message);
                this.updateReceiverStatus('连接错误', 'fas fa-exclamation-triangle', 'error');
            });

        } catch (error) {
            console.error('启动接收端失败:', error);
            toastr.error('启动接收端失败');
        }
    }

    generatePeerId() {
        // 生成一个简短的ID，便于输入
        const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
        let id = '';
        for (let i = 0; i < 6; i++) {
            id += chars.charAt(Math.floor(Math.random() * chars.length));
        }
        return id;
    }

    generateQRCode(data) {
        const qrcodeElement = document.getElementById('qrcode');
        qrcodeElement.innerHTML = '';
        
        QRCode.toCanvas(qrcodeElement, data, {
            width: 200,
            height: 200,
            margin: 1,
            color: {
                dark: '#4361ee',
                light: '#ffffff'
            },
            errorCorrectionLevel: 'H'
        }, function (error) {
            if (error) {
                console.error('生成二维码失败:', error);
                toastr.error('生成二维码失败');
            }
        });
    }

    updateReceiverStatus(text, icon, status = 'info') {
        const statusElement = document.getElementById('receiverStatus');
        const iconElement = document.getElementById('receiverStatusIcon');
        const peerStatus = document.getElementById('peerStatus');
        
        statusElement.textContent = text;
        iconElement.innerHTML = `<i class="${icon}"></i>`;
        peerStatus.textContent = text;
        
        // 更新状态类
        peerStatus.className = 'value status-indicator';
        if (status === 'connected') {
            peerStatus.classList.add('connected');
            document.getElementById('connectedSection').classList.remove('hidden');
        } else if (status === 'error') {
            peerStatus.classList.add('disconnected');
        } else {
            peerStatus.classList.add('pending');
        }
    }

    handleIncomingConnection(conn) {
        console.log('收到连接请求:', conn.peer);
        
        conn.on('open', () => {
            console.log('连接已建立:', conn.peer);
            this.connectedPeers.set(conn.peer, conn);
            this.updateConnectedDevices();
            this.updateReceiverStatus('已连接', 'fas fa-link', 'connected');
            toastr.success(`设备 ${conn.peer} 已连接`);
            
            // 监听数据
            this.setupConnectionListeners(conn);
        });

        conn.on('close', () => {
            console.log('连接关闭:', conn.peer);
            this.connectedPeers.delete(conn.peer);
            this.updateConnectedDevices();
            toastr.warning(`设备 ${conn.peer} 已断开`);
            
            if (this.connectedPeers.size === 0) {
                this.updateReceiverStatus('等待连接...', 'fas fa-wifi', 'pending');
                document.getElementById('connectedSection').classList.add('hidden');
            }
        });

        conn.on('error', (err) => {
            console.error('连接错误:', err);
            toastr.error(`连接错误: ${err.message}`);
        });
    }

    setupConnectionListeners(conn) {
        conn.on('data', (data) => {
            try {
                const parsed = JSON.parse(data);
                this.handleReceivedData(parsed, conn);
            } catch (error) {
                console.error('解析数据失败:', error);
                // 可能是二进制数据，直接处理
                this.handleBinaryData(data, conn);
            }
        });
    }

    handleReceivedData(data, conn) {
        console.log('收到数据:', data);
        
        switch (data.type) {
            case 'file_metadata':
                this.handleFileMetadata(data, conn);
                break;
            case 'file_chunk':
                this.handleFileChunk(data, conn);
                break;
            case 'file_end':
                this.handleFileEnd(data, conn);
                break;
            case 'file_transfer_complete':
                this.handleTransferComplete(data, conn);
                break;
        }
    }

    handleBinaryData(data, conn) {
        // 处理二进制数据（备用方案）
        if (data instanceof ArrayBuffer) {
            console.log('收到二进制数据:', data.byteLength);
        }
    }

    async handleFileMetadata(metadata, conn) {
        const fileId = metadata.fileId;
        
        this.receivedFiles.set(fileId, {
            name: metadata.name,
            size: metadata.size,
            type: metadata.type,
            totalChunks: metadata.totalChunks,
            receivedChunks: 0,
            chunks: new Array(metadata.totalChunks),
            receivedSize: 0,
            startTime: Date.now()
        });
        
        toastr.info(`开始接收: ${metadata.name}`);
        
        // 发送确认
        conn.send(JSON.stringify({
            type: 'file_ack',
            fileId: fileId,
            status: 'ready'
        }));
    }

    handleFileChunk(chunkData, conn) {
        const fileId = chunkData.fileId;
        const fileInfo = this.receivedFiles.get(fileId);
        
        if (!fileInfo) {
            console.error('找不到文件信息:', fileId);
            return;
        }
        
        // 转换base64数据为ArrayBuffer
        const chunk = this.base64ToArrayBuffer(chunkData.data);
        fileInfo.chunks[chunkData.chunkIndex] = chunk;
        fileInfo.receivedChunks++;
        fileInfo.receivedSize += chunk.byteLength;
        
        // 计算进度
        const progress = Math.round((fileInfo.receivedChunks / fileInfo.totalChunks) * 100);
        
        // 每接收10%或最后一块时发送进度更新
        if (progress % 10 === 0 || fileInfo.receivedChunks === fileInfo.totalChunks) {
            conn.send(JSON.stringify({
                type: 'file_progress',
                fileId: fileId,
                progress: progress,
                receivedChunks: fileInfo.receivedChunks,
                totalChunks: fileInfo.totalChunks
            }));
        }
    }

    handleFileEnd(endData, conn) {
        const fileId = endData.fileId;
        const fileInfo = this.receivedFiles.get(fileId);
        
        if (!fileInfo || fileInfo.receivedChunks !== fileInfo.totalChunks) {
            console.error('文件接收不完整:', fileId);
            toastr.error(`文件 ${fileInfo?.name || fileId} 接收不完整`);
            return;
        }
        
        // 合并所有chunks
        const totalSize = fileInfo.chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
        const fileData = new Uint8Array(totalSize);
        let offset = 0;
        
        for (const chunk of fileInfo.chunks) {
            fileData.set(new Uint8Array(chunk), offset);
            offset += chunk.byteLength;
        }
        
        // 创建文件对象
        const blob = new Blob([fileData], { type: fileInfo.type });
        const url = URL.createObjectURL(blob);
        
        // 添加到UI
        this.addReceivedFileToUI(fileInfo.name, blob, url);
        
        // 计算传输速度
        const duration = Date.now() - fileInfo.startTime;
        const speed = fileInfo.size / (duration / 1000); // bytes per second
        
        toastr.success(`已接收: ${fileInfo.name} (${this.formatFileSize(fileInfo.size)})`);
        
        // 清理
        this.receivedFiles.delete(fileId);
        
        // 发送完成确认
        conn.send(JSON.stringify({
            type: 'file_received',
            fileId: fileId,
            status: 'success',
            speed: Math.round(speed)
        }));
    }

    addReceivedFileToUI(fileName, blob, url) {
        const filesList = document.getElementById('filesList');
        const emptyState = document.getElementById('emptyFiles');
        
        if (emptyState) {
            emptyState.style.display = 'none';
        }
        
        const fileId = 'file_' + Date.now();
        const fileSize = blob.size;
        const fileType = blob.type || 'application/octet-stream';
        const icon = this.getFileIcon(fileType);
        
        const fileItem = document.createElement('div');
        fileItem.className = 'file-item';
        fileItem.id = fileId;
        
        fileItem.innerHTML = `
            <div class="file-icon">
                <i class="fas ${icon}"></i>
            </div>
            <div class="file-info">
                <div class="file-name">${fileName}</div>
                <div class="file-meta">
                    <span>${this.formatFileSize(fileSize)}</span>
                    <span>${this.getFileTypeDescription(fileType)}</span>
                    <span>${new Date().toLocaleTimeString()}</span>
                </div>
            </div>
            <div class="file-actions">
                ${this.canPreview(fileType) ? `
                    <button class="btn-action btn-open" onclick="app.previewFile('${url}', '${fileType}')">
                        <i class="fas fa-eye"></i> 预览
                    </button>
                ` : ''}
                <button class="btn-action btn-download" onclick="app.downloadFile('${fileName}', '${url}')">
                    <i class="fas fa-download"></i> 下载
                </button>
                <button class="btn-action" style="background: var(--danger)" onclick="app.removeReceivedFile('${fileId}', '${url}')">
                    <i class="fas fa-trash"></i>
                </button>
            </div>
        `;
        
        filesList.insertBefore(fileItem, filesList.firstChild);
    }

    canPreview(mimeType) {
        return mimeType.startsWith('image/') || 
               mimeType.startsWith('video/') || 
               mimeType.startsWith('audio/') ||
               mimeType.includes('pdf') ||
               mimeType.includes('text/');
    }

    previewFile(url, type) {
        if (type.includes('pdf')) {
            window.open(url, '_blank');
        } else if (type.startsWith('image/')) {
            window.open(url, '_blank');
        } else if (type.startsWith('text/')) {
            window.open(url, '_blank');
        } else {
            // 对于视频/音频，创建预览窗口
            const previewWindow = window.open('', '_blank');
            previewWindow.document.write(`
                <!DOCTYPE html>
                <html>
                <head>
                    <title>预览文件</title>
                    <style>
                        body { margin: 0; padding: 20px; background: #f5f5f5; }
                        .container { max-width: 800px; margin: 0 auto; }
                        .media-container { background: white; padding: 20px; border-radius: 10px; box-shadow: 0 2px 10px rgba(0,0,0,0.1); }
                        ${type.startsWith('video/') ? `
                            video { width: 100%; max-height: 70vh; }
                        ` : ''}
                        ${type.startsWith('audio/') ? `
                            audio { width: 100%; }
                        ` : ''}
                    </style>
                </head>
                <body>
                    <div class="container">
                        <div class="media-container">
                            ${type.startsWith('video/') ? `<video controls autoplay><source src="${url}" type="${type}"></video>` : ''}
                            ${type.startsWith('audio/') ? `<audio controls autoplay><source src="${url}" type="${type}"></audio>` : ''}
                        </div>
                    </div>
                </body>
                </html>
            `);
        }
    }

    downloadFile(fileName, url) {
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
    }

    removeReceivedFile(fileId, url) {
        const fileElement = document.getElementById(fileId);
        if (fileElement) {
            fileElement.remove();
        }
        URL.revokeObjectURL(url);
        
        // 如果没有文件了，显示空状态
        const filesList = document.getElementById('filesList');
        if (filesList.children.length === 0) {
            document.getElementById('emptyFiles').style.display = 'block';
        }
    }

    updateConnectedDevices() {
        const deviceList = document.getElementById('deviceList');
        const connectedCount = document.getElementById('connectedCount');
        
        deviceList.innerHTML = '';
        connectedCount.textContent = this.connectedPeers.size;
        
        this.connectedPeers.forEach((conn, peerId) => {
            const deviceItem = document.createElement('div');
            deviceItem.className = 'device-item';
            deviceItem.innerHTML = `
                <div class="device-icon">
                    <i class="fas fa-laptop"></i>
                </div>
                <div class="device-info">
                    <div class="device-name">设备 ${peerId}</div>
                    <div class="device-status">已连接</div>
                </div>
            `;
            deviceList.appendChild(deviceItem);
        });
    }

    // 发送端逻辑
    startAsSender() {
        // 初始化相机
        this.initCamera();
    }

    async initCamera() {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ 
                video: { facingMode: 'environment' } 
            });
            const video = document.getElementById('cameraPreview');
            video.srcObject = stream;
            this.cameraStream = stream;
            
            // 开始扫描二维码
            this.startQRScanning();
        } catch (error) {
            console.error('无法访问相机:', error);
            toastr.warning('相机访问失败，请使用ID连接');
        }
    }

    startQRScanning() {
        const video = document.getElementById('cameraPreview');
        const canvas = document.getElementById('qrCanvas');
        const context = canvas.getContext('2d');
        
        function scanQRCode() {
            if (video.readyState === video.HAVE_ENOUGH_DATA) {
                canvas.width = video.videoWidth;
                canvas.height = video.videoHeight;
                context.drawImage(video, 0, 0, canvas.width, canvas.height);
                
                try {
                    const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
                    const code = jsQR(imageData.data, canvas.width, canvas.height);
                    
                    if (code) {
                        console.log('扫描到二维码:', code.data);
                        // 这里需要jsQR库，我们先使用简单的方法
                        // 在实际应用中，需要引入jsQR库
                        // app.connectToReceiver(code.data);
                    }
                } catch (error) {
                    console.error('扫描二维码失败:', error);
                }
            }
            
            requestAnimationFrame(scanQRCode);
        }
        
        requestAnimationFrame(scanQRCode);
    }

    switchConnectionMethod(method) {
        const tabInput = document.getElementById('tabInput');
        const tabQR = document.getElementById('tabQR');
        const inputContent = document.getElementById('methodInputContent');
        const qrContent = document.getElementById('methodQRContent');
        
        if (method === 'input') {
            tabInput.classList.add('active');
            tabQR.classList.remove('active');
            inputContent.classList.remove('hidden');
            qrContent.classList.add('hidden');
        } else {
            tabInput.classList.remove('active');
            tabQR.classList.add('active');
            inputContent.classList.add('hidden');
            qrContent.classList.remove('hidden');
        }
    }

    async connectToReceiver() {
        const receiverId = document.getElementById('receiverId').value.trim();
        
        if (!receiverId) {
            toastr.error('请输入接收端ID');
            return;
        }
        
        if (receiverId.length < 3) {
            toastr.error('ID格式不正确');
            return;
        }
        
        this.showSenderStatus('正在连接...', 'fas fa-sync-alt fa-spin', '正在建立P2P连接');
        
        try {
            // 初始化Peer
            const senderId = 'sender_' + this.generatePeerId();
            this.peer = new Peer(senderId, {
                host: '0.peerjs.com',
                port: 443,
                path: '/',
                secure: true,
                debug: 2
            });
            
            this.peer.on('open', (id) => {
                console.log('发送端已连接，ID:', id);
                
                // 连接到接收端
                this.connection = this.peer.connect(receiverId, {
                    reliable: true,
                    serialization: 'json'
                });
                
                this.setupSenderConnection();
            });
            
            this.peer.on('error', (err) => {
                console.error('Peer错误:', err);
                toastr.error('连接失败: ' + err.message);
                this.showSenderStatus('连接失败', 'fas fa-exclamation-triangle', '请检查ID是否正确');
            });
            
        } catch (error) {
            console.error('连接失败:', error);
            toastr.error('连接失败: ' + error.message);
            this.showSenderStatus('连接失败', 'fas fa-exclamation-triangle', '连接过程中发生错误');
        }
    }

    setupSenderConnection() {
        this.connection.on('open', () => {
            console.log('已连接到接收端');
            toastr.success('连接成功！');
            
            this.showSenderStatus('连接成功', 'fas fa-check-circle', '准备发送文件');
            
            // 隐藏状态显示，显示文件发送区域
            setTimeout(() => {
                document.getElementById('senderStatus').classList.add('hidden');
                document.getElementById('fileSection').classList.remove('hidden');
            }, 1000);
        });
        
        this.connection.on('data', (data) => {
            try {
                const parsed = JSON.parse(data);
                this.handleSenderData(parsed);
            } catch (error) {
                console.error('解析接收端数据失败:', error);
            }
        });
        
        this.connection.on('close', () => {
            console.log('连接已关闭');
            toastr.warning('连接已断开');
            this.showSenderStatus('连接断开', 'fas fa-unlink', '请重新连接');
            document.getElementById('fileSection').classList.add('hidden');
        });
        
        this.connection.on('error', (err) => {
            console.error('连接错误:', err);
            toastr.error('连接错误: ' + err.message);
        });
    }

    showSenderStatus(text, icon, detail = '') {
        const statusContainer = document.getElementById('senderStatus');
        const statusText = document.getElementById('statusText');
        const statusDetail = document.getElementById('statusDetail');
        
        statusText.textContent = text;
        statusText.innerHTML = `<i class="${icon}"></i> ${text}`;
        statusDetail.textContent = detail;
        statusContainer.classList.remove('hidden');
    }

    handleSenderData(data) {
        console.log('收到接收端数据:', data);
        
        switch (data.type) {
            case 'file_ack':
                if (data.status === 'ready') {
                    // 开始发送文件块
                    this.sendNextChunk(data.fileId);
                }
                break;
            case 'file_progress':
                this.updateTransferProgress(data);
                break;
            case 'file_received':
                this.handleFileReceived(data);
                break;
        }
    }

    handleFileSelection(fileList) {
        if (!fileList.length) return;
        
        Array.from(fileList).forEach(file => {
            const fileId = 'send_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
            this.filesToSend.set(fileId, {
                id: fileId,
                file: file,
                name: file.name,
                size: file.size,
                type: file.type,
                status: 'pending',
                progress: 0
            });
        });
        
        this.updateFileListUI();
    }

    updateFileListUI() {
        const fileList = document.getElementById('fileList');
        const fileCount = document.getElementById('fileCount');
        const totalSize = document.getElementById('totalSize');
        
        fileList.innerHTML = '';
        
        let totalBytes = 0;
        
        this.filesToSend.forEach((fileInfo, fileId) => {
            totalBytes += fileInfo.size;
            
            const fileItem = document.createElement('div');
            fileItem.className = 'file-item';
            fileItem.innerHTML = `
                <div class="file-icon">
                    <i class="fas ${this.getFileIcon(fileInfo.type)}"></i>
                </div>
                <div class="file-info">
                    <div class="file-name">${fileInfo.name}</div>
                    <div class="file-meta">
                        <span>${this.formatFileSize(fileInfo.size)}</span>
                        <span>${this.getFileTypeDescription(fileInfo.type)}</span>
                        <span class="file-status">${this.getStatusText(fileInfo.status)}</span>
                    </div>
                </div>
                <div class="file-actions">
                    <button class="btn-action" onclick="app.sendSingleFile('${fileId}')" 
                            ${fileInfo.status !== 'pending' ? 'disabled style="opacity:0.5"' : ''}>
                        <i class="fas fa-paper-plane"></i> 发送
                    </button>
                    <button class="btn-action" style="background: var(--danger)" onclick="app.removeFile('${fileId}')">
                        <i class="fas fa-trash"></i>
                    </button>
                </div>
            `;
            
            fileList.appendChild(fileItem);
        });
        
        fileCount.textContent = this.filesToSend.size;
        totalSize.textContent = this.formatFileSize(totalBytes);
    }

    getStatusText(status) {
        const statusMap = {
            'pending': '等待发送',
            'sending': '发送中',
            'sent': '已发送',
            'error': '发送失败'
        };
        return statusMap[status] || status;
    }

    async sendSingleFile(fileId) {
        if (!this.connection || this.connection.open !== true) {
            toastr.error('未连接到接收端');
            return;
        }
        
        const fileInfo = this.filesToSend.get(fileId);
        if (!fileInfo) return;
        
        fileInfo.status = 'sending';
        this.updateFileListUI();
        
        try {
            await this.sendFile(fileInfo);
            fileInfo.status = 'sent';
            toastr.success(`已发送: ${fileInfo.name}`);
        } catch (error) {
            console.error('发送文件失败:', error);
            fileInfo.status = 'error';
            toastr.error(`发送失败: ${fileInfo.name}`);
        }
        
        this.updateFileListUI();
    }

    async sendAllFiles() {
        if (!this.connection || this.connection.open !== true) {
            toastr.error('未连接到接收端');
            return;
        }
        
        if (this.filesToSend.size === 0) {
            toastr.warning('没有文件可发送');
            return;
        }
        
        // 显示进度条
        document.getElementById('progressSection').classList.remove('hidden');
        
        let successCount = 0;
        let failCount = 0;
        
        for (const [fileId, fileInfo] of this.filesToSend) {
            if (fileInfo.status === 'pending') {
                try {
                    fileInfo.status = 'sending';
                    this.updateFileListUI();
                    
                    await this.sendFile(fileInfo);
                    
                    fileInfo.status = 'sent';
                    successCount++;
                    toastr.success(`已发送: ${fileInfo.name}`);
                } catch (error) {
                    console.error('发送文件失败:', error);
                    fileInfo.status = 'error';
                    failCount++;
                    toastr.error(`发送失败: ${fileInfo.name}`);
                }
                
                this.updateFileListUI();
            }
        }
        
        // 显示结果
        if (failCount === 0) {
            toastr.success(`所有文件发送完成 (${successCount}个)`);
        } else {
            toastr.warning(`发送完成: ${successCount}个成功, ${failCount}个失败`);
        }
    }

    async sendFile(fileInfo) {
        return new Promise(async (resolve, reject) => {
            try {
                const CHUNK_SIZE = 16 * 1024; // 16KB
                const totalChunks = Math.ceil(fileInfo.size / CHUNK_SIZE);
                
                // 发送文件元数据
                this.connection.send(JSON.stringify({
                    type: 'file_metadata',
                    fileId: fileInfo.id,
                    name: fileInfo.name,
                    size: fileInfo.size,
                    type: fileInfo.type,
                    totalChunks: totalChunks
                }));
                
                // 等待接收端确认
                const waitForAck = new Promise((ackResolve, ackReject) => {
                    const timeout = setTimeout(() => {
                        ackReject(new Error('等待确认超时'));
                    }, 10000);
                    
                    const ackHandler = (data) => {
                        try {
                            const parsed = JSON.parse(data);
                            if (parsed.type === 'file_ack' && parsed.fileId === fileInfo.id) {
                                clearTimeout(timeout);
                                this.connection.off('data', ackHandler);
                                ackResolve();
                            }
                        } catch (error) {
                            // 忽略解析错误
                        }
                    };
                    
                    this.connection.on('data', ackHandler);
                });
                
                await waitForAck;
                
                // 读取并发送文件块
                const reader = fileInfo.file.stream().getReader();
                let chunkIndex = 0;
                let bytesSent = 0;
                const startTime = Date.now();
                
                this.currentTransfer = {
                    fileId: fileInfo.id,
                    fileName: fileInfo.name,
                    totalSize: fileInfo.size,
                    startTime: startTime,
                    bytesSent: 0
                };
                
                // 更新进度UI
                this.updateProgressUI(fileInfo.name, 0, fileInfo.size, 0);
                
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    
                    // 转换ArrayBuffer为base64
                    const base64Chunk = this.arrayBufferToBase64(value);
                    
                    // 发送文件块
                    this.connection.send(JSON.stringify({
                        type: 'file_chunk',
                        fileId: fileInfo.id,
                        chunkIndex: chunkIndex,
                        data: base64Chunk,
                        totalChunks: totalChunks
                    }));
                    
                    chunkIndex++;
                    bytesSent += value.byteLength;
                    
                    if (this.currentTransfer) {
                        this.currentTransfer.bytesSent = bytesSent;
                        
                        // 计算进度
                        const progress = Math.round((bytesSent / fileInfo.size) * 100);
                        const elapsedTime = Date.now() - startTime;
                        const speed = bytesSent / (elapsedTime / 1000); // bytes per second
                        
                        // 更新UI
                        this.updateProgressUI(
                            fileInfo.name,
                            progress,
                            fileInfo.size,
                            bytesSent,
                            speed
                        );
                        
                        // 限制发送速度，避免阻塞
                        if (chunkIndex % 10 === 0) {
                            await new Promise(resolve => setTimeout(resolve, 10));
                        }
                    }
                }
                
                // 发送文件结束标记
                this.connection.send(JSON.stringify({
                    type: 'file_end',
                    fileId: fileInfo.id
                }));
                
                reader.releaseLock();
                resolve();
                
            } catch (error) {
                reject(error);
            }
        });
    }

    updateProgressUI(fileName, progress, totalSize, bytesSent, speed = 0) {
        const progressFill = document.getElementById('progressFill');
        const progressPercent = document.getElementById('progressPercent');
        const currentFileName = document.getElementById('currentFileName');
        const bytesTransferred = document.getElementById('bytesTransferred');
        const totalBytes = document.getElementById('totalBytes');
        const transferSpeed = document.getElementById('transferSpeed');
        const timeRemaining = document.getElementById('timeRemaining');
        
        progressFill.style.width = `${progress}%`;
        progressPercent.textContent = `${progress}%`;
        currentFileName.textContent = fileName;
        bytesTransferred.textContent = this.formatFileSize(bytesSent);
        totalBytes.textContent = this.formatFileSize(totalSize);
        transferSpeed.textContent = `${this.formatFileSize(speed)}/s`;
        
        // 计算剩余时间
        if (speed > 0 && progress < 100) {
            const remainingBytes = totalSize - bytesSent;
            const remainingSeconds = remainingBytes / speed;
            timeRemaining.textContent = this.formatTime(remainingSeconds);
        } else {
            timeRemaining.textContent = '--';
        }
    }

    updateTransferProgress(data) {
        // 更新单个文件的传输进度（接收端发回的）
        console.log('传输进度:', data);
    }

    handleFileReceived(data) {
        console.log('文件接收完成:', data);
        
        // 隐藏进度条
        setTimeout(() => {
            document.getElementById('progressSection').classList.add('hidden');
        }, 1000);
    }

    sendNextChunk(fileId) {
        // 发送下一个文件块
    }

    removeFile(fileId) {
        this.filesToSend.delete(fileId);
        this.updateFileListUI();
    }

    clearFiles() {
        this.filesToSend.clear();
        this.updateFileListUI();
        toastr.info('已清空文件列表');
    }

    // 工具方法
    arrayBufferToBase64(buffer) {
        let binary = '';
        const bytes = new Uint8Array(buffer);
        for (let i = 0; i < bytes.byteLength; i++) {
            binary += String.fromCharCode(bytes[i]);
        }
        return btoa(binary);
    }

    base64ToArrayBuffer(base64) {
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
        }
        return bytes.buffer;
    }

    formatFileSize(bytes) {
        if (bytes === 0) return '0 B';
        const k = 1024;
        const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
    }

    formatTime(seconds) {
        if (seconds < 60) return Math.round(seconds) + '秒';
        if (seconds < 3600) return Math.round(seconds / 60) + '分钟';
        return Math.round(seconds / 3600) + '小时';
    }

    getFileIcon(mimeType) {
        if (mimeType.startsWith('image/')) return 'fa-image';
        if (mimeType.startsWith('video/')) return 'fa-video';
        if (mimeType.startsWith('audio/')) return 'fa-music';
        if (mimeType.includes('pdf')) return 'fa-file-pdf';
        if (mimeType.includes('word') || mimeType.includes('document')) return 'fa-file-word';
        if (mimeType.includes('excel') || mimeType.includes('spreadsheet')) return 'fa-file-excel';
        if (mimeType.includes('zip') || mimeType.includes('rar') || mimeType.includes('archive')) return 'fa-file-archive';
        if (mimeType.includes('text/')) return 'fa-file-alt';
        return 'fa-file';
    }

    getFileTypeDescription(mimeType) {
        if (mimeType.startsWith('image/')) return '图片';
        if (mimeType.startsWith('video/')) return '视频';
        if (mimeType.startsWith('audio/')) return '音频';
        if (mimeType.includes('pdf')) return 'PDF文档';
        if (mimeType.includes('word') || mimeType.includes('document')) return 'Word文档';
        if (mimeType.includes('excel') || mimeType.includes('spreadsheet')) return 'Excel表格';
        if (mimeType.includes('zip') || mimeType.includes('rar') || mimeType.includes('archive')) return '压缩文件';
        if (mimeType.includes('text/')) return '文本文件';
        return '文件';
    }

    initQRScanner() {
        // 简化版的二维码扫描
        // 在实际应用中，可以使用jsQR库
    }

    toggleCamera() {
        const cameraBtn = document.getElementById('cameraStatus');
        const video = document.getElementById('cameraPreview');
        
        if (this.cameraStream) {
            this.cameraStream.getTracks().forEach(track => track.stop());
            this.cameraStream = null;
            video.srcObject = null;
            cameraBtn.textContent = '开启相机';
            toastr.info('相机已关闭');
        } else {
            this.initCamera();
            cameraBtn.textContent = '关闭相机';
        }
    }

    uploadQRCode() {
        document.getElementById('qrImageInput').click();
    }

    goBack() {
        this.mode = null;
        
        // 清理资源
        if (this.cameraStream) {
            this.cameraStream.getTracks().forEach(track => track.stop());
            this.cameraStream = null;
        }
        
        if (this.peer) {
            this.peer.destroy();
            this.peer = null;
        }
        
        this.connection = null;
        this.filesToSend.clear();
        this.connectedPeers.clear();
        
        // 隐藏所有容器
        document.querySelectorAll('.receiver-container, .sender-container')
            .forEach(el => el.classList.add('hidden'));
        
        document.getElementById('modeSelector').classList.remove('hidden');
    }

    clearReceivedFiles() {
        const filesList = document.getElementById('filesList');
        filesList.innerHTML = '';
        document.getElementById('emptyFiles').style.display = 'block';
        toastr.info('已清空接收的文件列表');
    }

    copyConnectionId() {
        const connectionId = document.getElementById('connectionId').textContent;
        navigator.clipboard.writeText(connectionId)
            .then(() => toastr.success('连接ID已复制到剪贴板'))
            .catch(() => toastr.error('复制失败'));
    }
}

// 初始化应用
const app = new FileTransferApp();

// 全局函数
function selectMode(mode) {
    app.selectMode(mode);
}

function goBack() {
    app.goBack();
}

function copyConnectionId() {
    app.copyConnectionId();
}

function connectToReceiver() {
    app.connectToReceiver();
}

function switchConnectionMethod(method) {
    app.switchConnectionMethod(method);
}

function triggerFileInput() {
    document.getElementById('fileInput').click();
}

function sendAllFiles() {
    app.sendAllFiles();
}

function clearFiles() {
    app.clearFiles();
}

function clearReceivedFiles() {
    app.clearReceivedFiles();
}