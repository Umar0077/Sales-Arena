// Isolated Next-server clock only. Never imported by application runtime.
const db = new URL(process.env.DATABASE_URL || 'http://invalid');
if (db.hostname !== '127.0.0.1' || db.port !== '54339' || db.pathname !== '/team_targets_test' || process.env.DAILY_HERO_SCHEDULER !== 'false') throw new Error('Night clock requires isolated DB and disabled scheduler');
const RealDate=Date, started=RealDate.now(), base=RealDate.parse('2026-12-09T15:40:00Z');
global.Date=class extends RealDate { constructor(...args){super(...(args.length?args:[base+RealDate.now()-started]));} static now(){return base+RealDate.now()-started;} static parse(value){return RealDate.parse(value);} static UTC(...args){return RealDate.UTC(...args);} };
