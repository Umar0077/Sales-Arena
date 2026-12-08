import { NextResponse,type NextRequest } from 'next/server';
import { requireAdmin,jsonError,requestIp,requestUserAgent } from '@/backend/auth/guard';
import { readDanceState,changeDance,broadcastDance } from '@/backend/cub/dance';
export const dynamic='force-dynamic';
export async function GET(req:NextRequest){const a=await requireAdmin(req);if(!a.ok)return a.response;try{return NextResponse.json({ok:true,...await readDanceState(a.pool)},{headers:{'Cache-Control':'no-store'}});}catch{return jsonError(503,'Dance settings unavailable; live dance must remain off');}}
export async function PUT(req:NextRequest){return mutate(req,false);}
export async function POST(req:NextRequest){return mutate(req,true);}
async function mutate(req:NextRequest,command:boolean){
  const a=await requireAdmin(req,{mutating:true});if(!a.ok)return a.response;
  try{const text=await req.text();if(text.length>4096)return jsonError(413,'Request too large');const b=JSON.parse(text);if(!b||typeof b!=='object'||Array.isArray(b))return jsonError(400,'Invalid request');
    const actor={adminId:a.ctx.admin.id,ip:requestIp(req),userAgent:requestUserAgent(req)};
    return NextResponse.json({ok:true,...command?{command:await broadcastDance(a.pool,b,actor)}:await changeDance(a.pool,b,actor)});
  }catch(e){return jsonError(409,e instanceof Error?e.message:'Dance action unavailable');}
}
