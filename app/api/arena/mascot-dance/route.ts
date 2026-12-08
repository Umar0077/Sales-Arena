import { NextResponse } from 'next/server';
import { getDbPool } from '@/database/client';
import { readDanceState } from '@/backend/cub/dance';
import { DEFAULT_DANCE } from '@/shared/cub/dance';
export const dynamic='force-dynamic';
export async function GET(){try{const p=getDbPool();if(!p)throw new Error();return NextResponse.json({ok:true,...await readDanceState(p)},{headers:{'Cache-Control':'no-store'}});}catch{return NextResponse.json({ok:false,config:DEFAULT_DANCE,revision:0},{status:503,headers:{'Cache-Control':'no-store'}});}}
