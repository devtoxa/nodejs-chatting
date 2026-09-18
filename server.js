const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

const MAX_SERVER_USERS = 8;
const MAX_ROOM_USERS = 4;
let currentServerUsers = 0;

// 방별 인원 현황
const roomUserCounts = {
  '/C1': { R1: 0, R2: 0 },
  '/C2': { R1: 0, R2: 0 }
};

// 방별 대화 내역 (서버 켜져 있는 동안만 유지)
const roomHistory = {
  '/C1': { R1: [], R2: [] },
  '/C2': { R1: [], R2: [] }
};

const channels = ['/C1', '/C2'];

// 전체 채널/방 인원 상태를 모든 클라이언트에 브로드캐스트하는 함수
function broadcastStats() {
  const stats = {
    server: { current: currentServerUsers, max: MAX_SERVER_USERS },
    rooms: roomUserCounts,
    maxRoomUsers: MAX_ROOM_USERS
  };

  channels.forEach((channelPath) => {
    io.of(channelPath).emit('update_stats', stats);
  });
}

channels.forEach((channelPath) => {
  const channelNamespace = io.of(channelPath);

  channelNamespace.on('connection', (socket) => {
    // 연결 시점 인원 현황 먼저 전송
    socket.emit('update_stats', {
      server: { current: currentServerUsers, max: MAX_SERVER_USERS },
      rooms: roomUserCounts,
      maxRoomUsers: MAX_ROOM_USERS
    });

    socket.on('join_room', ({ room, user }) => {
      const currentRoomCount = roomUserCounts[channelPath][room] || 0;

      // 이미 서버 인원 카운트가 되지 않은 새 접속자인 경우 체크
      if (!socket.isEntered) {
        if (currentServerUsers >= MAX_SERVER_USERS) {
          socket.emit('error_msg', '서버 정원 초과 (최대 8명)');
          return socket.disconnect(true);
        }
      }

      if (currentRoomCount >= MAX_ROOM_USERS) {
        return socket.emit('error_msg', `${room} 방 정원 초과 (최대 4명)`);
      }

      // 이전 방 퇴장 처리
      if (socket.currentRoom) {
        socket.leave(socket.currentRoom);
        roomUserCounts[channelPath][socket.currentRoom]--;
      } else {
        // 첫 입장일 때 서버 전체 인원 수 증가
        currentServerUsers++;
        socket.isEntered = true;
      }

      socket.join(room);
      socket.currentRoom = room;
      socket.userName = user;
      roomUserCounts[channelPath][room]++;

      // 1. 기존 대화 내역 전송
      socket.emit('chat_history', roomHistory[channelPath][room] || []);

      // 2. 방 알림
      channelNamespace.to(room).emit('chat_message', {
        user: 'SYSTEM',
        text: `${user} 님이 입장하셨습니다.`
      });

      socket.emit('joined_success', { channel: channelPath, room, user });

      // 3. 인원 상태 변경 업데이트 방송
      broadcastStats();
    });

    socket.on('send_message', (msg) => {
      if (socket.currentRoom) {
        const msgData = { user: socket.userName, text: msg };

        const history = roomHistory[channelPath][socket.currentRoom];
        history.push(msgData);
        if (history.length > 100) history.shift();

        channelNamespace.to(socket.currentRoom).emit('chat_message', msgData);
      }
    });

    socket.on('disconnect', () => {
      if (socket.isEntered) {
        currentServerUsers = Math.max(0, currentServerUsers - 1);
        if (socket.currentRoom) {
          roomUserCounts[channelPath][socket.currentRoom] = Math.max(
            0,
            roomUserCounts[channelPath][socket.currentRoom] - 1
          );
          channelNamespace.to(socket.currentRoom).emit('chat_message', {
            user: 'SYSTEM',
            text: `${socket.userName} 님이 퇴장하셨습니다.`
          });
        }
        broadcastStats();
      }
    });
  });
});

server.listen(3000, () => {
  console.log('Server running on http://localhost:3000');
});