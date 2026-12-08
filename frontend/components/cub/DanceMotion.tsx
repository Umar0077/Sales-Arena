'use client';
import { useEffect,useRef,type ReactNode } from 'react';
import type { Routine } from '@/shared/cub/dance';
import './dance.css';
// Seven choreographies using the original SVG's shoulder, hip and neck pivots.
// Each pose: left arm, right arm, left foot, right foot, body, head, horizontal glide.
export const POSES:Record<Routine,number[][]>={
 horse:[[35,-35,0,0,0,0,0],[65,-45,-18,10,-5,4,-4],[35,-35,0,0,0,0,0],[45,-65,10,-18,5,-4,4]],
 shuffle:[[20,-35,0,0,-4,4,-8],[-40,25,-22,8,5,-6,-16],[35,-20,0,0,4,-4,8],[-25,40,8,-22,-5,6,16]],
 glide:[[-15,25,-10,10,-6,5,12],[20,-10,18,-12,-4,-3,4],[-15,25,10,-10,-6,5,-8],[20,-10,-12,18,-4,-3,-16]],
 robot:[[75,0,0,0,0,-12,0],[75,-75,-10,0,7,-12,4],[0,-75,0,0,0,12,0],[75,-75,0,-10,-7,12,-4]],
 disco:[[-120,-20,-15,5,-8,8,-6],[-60,30,0,0,0,0,0],[20,120,5,-15,8,-8,6],[-30,60,0,0,0,0,0]],
 victory:[[-140,140,0,0,0,0,0],[-115,115,-22,5,-6,5,-6],[-140,140,0,0,0,0,0],[-115,115,5,-22,6,-5,6]],
 freestyle:[[-90,30,-25,0,-8,10,-8],[40,110,0,-25,8,-10,8],[90,-70,-10,15,-5,8,0],[-130,130,15,-10,4,-8,0]],
};
export function DanceMotion({routine,reduced=false,children,onStarted}:{routine:Routine|null;reduced?:boolean;children:ReactNode;onStarted?:()=>void}){
 const ref=useRef<HTMLDivElement>(null);const start=useRef(onStarted);start.current=onStarted;
 useEffect(()=>{
  if(!routine||!ref.current)return;
  const root=ref.current;const animations:Animation[]=[];const p=POSES[routine];
  const parts=['.cub-arm-l','.cub-arm-r','.cub-leg-l','.cub-leg-r','.cub-body','.cub-head','.cub-rig'];
  if(!reduced)parts.forEach((selector,part)=>{
   const el=root.querySelector(selector);if(!el)return;const frames:Keyframe[]=[];
   // 10 musical bars plus entry/exit blending, all finishing exactly at 15 s.
   for(let i=0;i<=40;i++){const pose=p[i%4];const envelope=i===0||i===40?0:i===1||i===39?.6:1;const a=pose[part]*envelope;
    frames.push({offset:i/40,transform:part===6?`translate(${a}px,${i%2?-4*envelope:0}px)`:part===2||part===3?`translateY(${i%4===(part===2?1:3)?-6*envelope:0}px) rotate(${a}deg)`:`rotate(${a}deg)`,easing:routine==='robot'?'steps(2,end)':'ease-in-out'});
   }
   animations.push(el.animate(frames,{duration:15000,fill:'none'}));
  });
  const frame=requestAnimationFrame(()=>start.current?.());
  return()=>{cancelAnimationFrame(frame);animations.forEach(a=>a.cancel());};
 },[routine,reduced]);
 return <div ref={ref} className={routine?'mascot-dancing':''} data-dance={routine??'idle'} data-low-motion={reduced} style={{width:'100%',height:'100%'}}>{children}</div>;
}
