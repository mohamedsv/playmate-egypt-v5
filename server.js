const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());
app.use(express.static(__dirname));

const DATA_FILE = path.join(__dirname, 'playmate-state.json');
const ADMIN_30_KEY = process.env.ADMIN_30_KEY || 'PM2026EGYPTADMINMASTERKEY99887';

const defaultState = {
    matches: [
        {
            id: 1,
            title: "Friday Night Turf Showdown",
            pitch: "6th October Park",
            lat: 29.9723,
            lng: 30.9430,
            format: "5-a-side",
            date: "2026-12-18",
            time: "20:00 - 21:00",
            currentPlayers: 7,
            totalPlayers: 10,
            cost: 400,
            ageGroup: "18-25",
            host: "Karim S.",
            neededPosition: "Goalkeeper",
            createdAt: Date.now(),
            roster: [
                { name: "Karim S.", pos: "Midfielder", age: 22 },
                { name: "Omar H.", pos: "Defender", age: 23 },
                { name: "Aly M.", pos: "Forward", age: 21 }
            ]
        }
    ],
    chatMessages: {
        1: [
            { sender: "Karim S.", text: "Welcome to PLAYMATE Egypt! Pitch #2 is booked.", time: "18:30", isHost: true }
        ]
    },
    users: [],
    tournaments: [
        { id: 'ramadan-2026', name: 'Ramadan Night League 2026', teams: ['Cairo Tigers FC', 'Nile Warriors', 'Downtown Strikers'] }
    ],
    queue: []
};

function loadState() {
    try {
        if (fs.existsSync(DATA_FILE)) {
            const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
            return {
                matches: Array.isArray(parsed.matches) ? parsed.matches : defaultState.matches,
                chatMessages: parsed.chatMessages || defaultState.chatMessages,
                users: Array.isArray(parsed.users) ? parsed.users : [],
                tournaments: Array.isArray(parsed.tournaments) ? parsed.tournaments : defaultState.tournaments,
                queue: Array.isArray(parsed.queue) ? parsed.queue : []
            };
        }
    } catch (e) {}
    return JSON.parse(JSON.stringify(defaultState));
}

let state = loadState();
let onlineCount = 0;

function saveAndSync() {
    try {
        fs.writeFileSync(DATA_FILE, JSON.stringify(state, null, 2), 'utf8');
    } catch (e) {}
    io.emit('sync_state', {
        matches: state.matches,
        chatMessages: state.chatMessages,
        users: state.users,
        tournaments: state.tournaments,
        queue: state.queue,
        onlineCount: Math.max(1, onlineCount)
    });
}

app.get('/api/health', (req, res) => {
    res.json({ ok: true, service: 'PLAYMATE Egypt', currency: 'EGP' });
});

app.post('/api/host/login', (req, res) => {
    const { password } = req.body || {};
    if (password === ADMIN_30_KEY || password === 'PM-MASTER-EG-2026') {
        return res.json({ ok: true, token: ADMIN_30_KEY });
    }
    res.status(401).json({ ok: false, error: 'Invalid admin key' });
});

app.post('/api/host/delete-match', (req, res) => {
    const { token, matchId } = req.body || {};
    if (token !== ADMIN_30_KEY) return res.status(403).json({ ok: false });
    state.matches = state.matches.filter(m => String(m.id) !== String(matchId));
    saveAndSync();
    res.json({ ok: true });
});

app.post('/api/host/clear-all', (req, res) => {
    const { token } = req.body || {};
    if (token !== ADMIN_30_KEY) return res.status(403).json({ ok: false });
    state.matches = [];
    saveAndSync();
    res.json({ ok: true });
});

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

io.on('connection', (socket) => {
    onlineCount++;
    saveAndSync();

    socket.on('save_user_profile', (u) => {
        if (!u || !u.name) return;
        const idx = state.users.findIndex(x => (x.name || '').toLowerCase() === u.name.toLowerCase());
        const record = {
            name: u.name,
            pos: u.pos || 'Midfielder',
            age: Number(u.age) || 24,
            avatar: u.avatar || '',
            scoutOptIn: Boolean(u.scoutOptIn),
            friends: Array.isArray(u.friends) ? u.friends : [],
            goals: idx > -1 ? (state.users[idx].goals || 0) : 0,
            assists: idx > -1 ? (state.users[idx].assists || 0) : 0,
            rating: idx > -1 ? (state.users[idx].rating || 8.5) : 8.5
        };
        if (idx > -1) state.users[idx] = record;
        else state.users.push(record);
        saveAndSync();
    });

    socket.on('create_match', (m) => {
        if (!m || !m.title) return;
        state.matches.unshift({ ...m, id: m.id || Date.now(), createdAt: Date.now(), roster: Array.isArray(m.roster) ? m.roster : [] });
        saveAndSync();
    });

    socket.on('delete_match', ({ matchId, hostToken, requesterName }) => {
        const match = state.matches.find(m => String(m.id) === String(matchId));
        if (!match) return;
        const allowed = hostToken === ADMIN_30_KEY || (requesterName && (match.host || '').toLowerCase() === requesterName.toLowerCase());
        if (allowed) {
            state.matches = state.matches.filter(m => String(m.id) !== String(matchId));
            saveAndSync();
        }
    });

    socket.on('toggle_join', ({ matchId, player }) => {
        const match = state.matches.find(m => String(m.id) === String(matchId));
        if (!match || !player || !player.name) return;
        if (!Array.isArray(match.roster)) match.roster = [];
        const idx = match.roster.findIndex(p => (p.name || '').toLowerCase() === player.name.toLowerCase());
        if (idx > -1) {
            match.roster.splice(idx, 1);
            match.currentPlayers = Math.max(0, match.currentPlayers - 1);
        } else if (match.currentPlayers < match.totalPlayers) {
            match.roster.push(player);
            match.currentPlayers = match.roster.length;
        }
        saveAndSync();
    });

    socket.on('send_chat', ({ matchId, msg }) => {
        if (!matchId || !msg || !msg.text) return;
        if (!state.chatMessages[matchId]) state.chatMessages[matchId] = [];
        state.chatMessages[matchId].push(msg);
        saveAndSync();
    });

    socket.on('join_queue', (entry) => {
        if (!entry || !entry.playerName) return;
        state.queue = state.queue.filter(q => q.playerName !== entry.playerName);
        state.queue.push(entry);
        if (state.queue.length >= 2) {
            const p1 = state.queue.shift();
            const p2 = state.queue.shift();
            const mid = Date.now();
            state.matches.unshift({
                id: mid,
                title: `Auto-Matched ${p1.format} Squad`,
                pitch: p1.pitchName || '6th October Park',
                lat: p1.lat || 29.9723,
                lng: p1.lng || 30.9430,
                format: p1.format || '5-a-side',
                date: new Date().toISOString().slice(0, 10),
                time: 'ASAP',
                currentPlayers: 2,
                totalPlayers: 10,
                cost: 400,
                ageGroup: p1.ageGroup || '18-25',
                host: p1.playerName,
                neededPosition: p2.pos || 'Any',
                createdAt: Date.now(),
                roster: [p1, p2].map(p => ({ name: p.playerName, pos: p.pos || 'Midfielder', age: p.age || 24 }))
            });
            io.emit('match_found', { players: [p1.playerName, p2.playerName], pitch: p1.pitchName || '6th October Park' });
        }
        saveAndSync();
    });

    socket.on('leave_queue', ({ playerName }) => {
        state.queue = state.queue.filter(q => q.playerName !== playerName);
        saveAndSync();
    });

    socket.on('register_tournament_team', ({ teamName }) => {
        if (!teamName || !state.tournaments[0]) return;
        if (!state.tournaments[0].teams.includes(teamName)) state.tournaments[0].teams.push(teamName);
        saveAndSync();
    });

    socket.on('disconnect', () => {
        onlineCount = Math.max(0, onlineCount - 1);
        saveAndSync();
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
    console.log('PLAYMATE Egypt server listening on port ' + PORT);
});
