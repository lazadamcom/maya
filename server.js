const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e7 });

// Ensure uploads directory exists
const uploadDir = path.join(__dirname, 'public', 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

// Configure direct file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}-${safeName}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 } // 10MB max
});

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// File Upload Endpoint
app.post('/upload', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  res.json({
    url: `/uploads/${req.file.filename}`,
    originalName: req.file.originalname,
    mimeType: req.file.mimetype
  });
});

// In-memory chat storage (sessionId -> { id, messages: [], unreadForAdmin: 0 })
const sessions = {};

function getTime() {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

io.on('connection', (socket) => {
  // User joins their own chat room
  socket.on('join_user', (sessionId) => {
    socket.join(sessionId);
    if (!sessions[sessionId]) {
      sessions[sessionId] = { id: sessionId, messages: [], unreadForAdmin: 0 };
    }
    socket.emit('chat_history', sessions[sessionId].messages);
  });

  // Admin joins admin dashboard
  socket.on('join_admin', () => {
    socket.join('admins');
    socket.emit('sessions_list', Object.values(sessions));
  });

  // Admin selects a specific user chat
  socket.on('admin_open_session', (sessionId) => {
    socket.join(sessionId);
    if (sessions[sessionId]) {
      sessions[sessionId].unreadForAdmin = 0;
      sessions[sessionId].messages.forEach(m => {
        if (m.sender === 'user') m.read = true;
      });
      socket.emit('chat_history', sessions[sessionId].messages);
      io.to(sessionId).emit('messages_read', { by: 'admin' });
      io.to('admins').emit('sessions_list', Object.values(sessions));
    }
  });

  // Sending a message (User or Admin)
  socket.on('send_message', (data) => {
    const { sessionId, sender, text, file } = data;
    if (!sessions[sessionId]) {
      sessions[sessionId] = { id: sessionId, messages: [], unreadForAdmin: 0 };
    }
    const msg = {
      id: Date.now().toString() + Math.random().toString(36).slice(2, 6),
      sender,
      text: text || '',
      file: file || null,
      time: getTime(),
      read: false
    };
    sessions[sessionId].messages.push(msg);

    if (sender === 'user') {
      sessions[sessionId].unreadForAdmin += 1;
    }

    io.to(sessionId).emit('new_message', { sessionId, message: msg });
    io.to('admins').emit('sessions_list', Object.values(sessions));
  });

  // User reads admin messages
  socket.on('mark_read', ({ sessionId, reader }) => {
    if (!sessions[sessionId]) return;
    let changed = false;
    sessions[sessionId].messages.forEach(m => {
      if (m.sender !== reader && !m.read) {
        m.read = true;
        changed = true;
      }
    });
    if (changed) {
      io.to(sessionId).emit('messages_read', { by: reader });
    }
  });

  // Typing indicator
  socket.on('typing', ({ sessionId, sender, isTyping }) => {
    socket.to(sessionId).emit('user_typing', { sessionId, sender, isTyping });
    if (sender === 'user') {
      io.to('admins').emit('admin_user_typing', { sessionId, isTyping });
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Maya Christmas server running on port ${PORT}`);
});
