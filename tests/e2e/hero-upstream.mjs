// Isolated browser fixture only. Never used by application runtime or production.
import { createServer } from 'node:http';
createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  const date = new URL(req.url, 'http://127.0.0.1').searchParams.get('from');
  if (date === '2026-12-06') { res.end(JSON.stringify({ closers: [] })); return; }
  if (date === '2026-12-07' || date === '2026-12-08') {
    res.end(JSON.stringify({ closers: [
      { userCode: 'HERO-MAN', name: 'Mansoor Arshad', submitted: date === '2026-12-07' ? 15 : 6, validated: date === '2026-12-07' ? 12 : 4 },
      { userCode: 'HERO-ADE', name: 'Adeel Afzal', submitted: date === '2026-12-07' ? 10 : 12, validated: date === '2026-12-07' ? 8 : 10 },
    ] })); return;
  }
  res.end(JSON.stringify({ closers: [
    { userCode: 'HERO-MAN', name: 'Mansoor Arshad', submitted: 3, validated: 3 },
    { userCode: 'HERO-ADE', name: 'Adeel Afzal', submitted: 1, validated: 1 },
    { userCode: 'HERO-ROG', name: 'Roger Robinson', submitted: 1, validated: 1 },
  ] }));
}).listen(54340, '127.0.0.1');
