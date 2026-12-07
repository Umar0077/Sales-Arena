import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";
import {renderToStaticMarkup} from "react-dom/server";
import {CubCharacter} from "@/frontend/components/cub/CubCharacter";
import {CELEBRATION_SOUNDS} from "@/frontend/audio/celebration-sounds";
describe("Christmas refinement",()=>{
 it("ships only one second of PCM audio",()=>{const b=readFileSync("public/audio/christmas/ho-ho-ho.wav");expect(b.toString("ascii",0,4)).toBe("RIFF");expect(b.readUInt32LE(40)/b.readUInt32LE(28)).toBe(1);expect(Math.abs(b.readInt16LE(b.length-2))).toBeLessThan(10);});
 it("adds the beard to Santa costume only",()=>{expect(renderToStaticMarkup(<CubCharacter santa/>)).toContain("cub-santa-beard");expect(renderToStaticMarkup(<CubCharacter santa={false}/>)).not.toContain("cub-santa-beard");});
 it("keeps the single normal trumpet bonus asset",()=>expect(CELEBRATION_SOUNDS.bonus.src).toBe("/audio/celebrations/cash-bonus-trumpet.wav"));
});
