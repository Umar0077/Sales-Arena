// Isolated browser fixture only. Never used by application runtime or production.
import { createServer } from 'node:http';
createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ closers: [
    { userCode: 'HERO-MAN', name: 'Mansoor Arshad', submitted: 3, validated: 3 },
    { userCode: 'HERO-ADE', name: 'Adeel Afzal', submitted: 1, validated: 1 },
    { userCode: 'HERO-ROG', name: 'Roger Robinson', submitted: 1, validated: 1 },
  ] }));
}).listen(54340, '127.0.0.1');
