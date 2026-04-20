const socket = io();
const messagesDiv = document.getElementById('messages');
const messageInput = document.getElementById('messageInput');
const sendBtn = document.getElementById('sendBtn');
const startBtn = document.getElementById('startBtn');
const restartBtn = document.getElementById('restartBtn');
const statusDiv = document.getElementById('status');

let isConnected = false;

function updateStatus(status, message) {
    statusDiv.textContent = `Status: ${message}`;
    statusDiv.className = `status ${status}`;
}

function addMessage(type, content, metadata = {}) {
    const messageDiv = document.createElement('div');
    messageDiv.className = `message ${type}`;

    let text = content;
    if (metadata.tool_name) {
        text = `[${metadata.tool_name}] ${content}`;
    }

    messageDiv.textContent = text;
    messagesDiv.appendChild(messageDiv);
    messagesDiv.scrollTop = messagesDiv.scrollHeight;
}

function sendMessage() {
    const text = messageInput.value.trim();
    if (!text || !isConnected) return;

    // Send user message
    socket.emit('message', {
        type: 'user',
        content: text
    });

    addMessage('user', text);
    messageInput.value = '';
}

socket.on('connect', () => {
    updateStatus('connected', 'Connected to server');
});

socket.on('disconnect', () => {
    updateStatus('disconnected', 'Disconnected from server');
    isConnected = false;
    startBtn.disabled = false;
    restartBtn.disabled = true;
});

socket.on('message', (message) => {
    console.log('Received message:', message);

    switch (message.type) {
        case 'assistant':
            addMessage('assistant', message.content || '');
            break;
        case 'result':
            addMessage('result', message.content || '', message);
            break;
        case 'system':
            addMessage('system', message.content || '');
            break;
        case 'tool_progress':
            addMessage('system', `Tool: ${message.tool_name} - ${message.content || 'Running...'}`, message);
            break;
        case 'error':
        case 'api_retry':
            addMessage('error', message.content || 'An error occurred');
            break;
        case 'status':
            if (message.content === 'ready') {
                isConnected = true;
                startBtn.disabled = true;
                restartBtn.disabled = false;
                updateStatus('connected', 'OpenTony is ready');
            }
            break;
        default:
            // Handle other message types as needed
            break;
    }
});

socket.on('exit', (code) => {
    updateStatus('disconnected', `OpenTony exited with code ${code}`);
    isConnected = false;
    startBtn.disabled = false;
    restartBtn.disabled = true;
});

socket.on('error', (error) => {
    updateStatus('error', `Error: ${error}`);
    addMessage('error', `Connection error: ${error}`);
});

startBtn.addEventListener('click', () => {
    updateStatus('connecting', 'Starting OpenTony...');
    socket.emit('start');
});

restartBtn.addEventListener('click', () => {
    updateStatus('connecting', 'Restarting OpenTony...');
    socket.emit('restart');
});

sendBtn.addEventListener('click', sendMessage);

messageInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
        sendMessage();
    }
});

// Initial status
updateStatus('disconnected', 'Disconnected');