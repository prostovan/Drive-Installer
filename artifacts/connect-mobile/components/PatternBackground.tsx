/**
 * Telegram-style pattern backgrounds.
 * Dense, irregular (pseudo-random) placement of neon outline drawings.
 */
import React, { memo, useMemo } from "react";
import { View } from "react-native";
import Svg, {
  Circle, Rect, Line, Path, Ellipse, Polygon, G, Text as SvgText,
} from "react-native-svg";

export type PatternKey =
  | "animals" | "space" | "science" | "gaming" | "flowers" | "fantasy"
  | "sea" | "food" | "music" | "winter" | "tech" | "fashion";

// ─── Deterministic scatter ────────────────────────────────────────────────────
// LCG-based pseudo-random: produces the same positions every render (no useMemo needed)
function scatter(count: number, w: number, h: number, seed = 1): [number, number][] {
  const pts: [number, number][] = [];
  let sx = (seed * 1234567) >>> 0;
  let sy = (seed * 7654321) >>> 0;
  const pad = 22; // keep elements away from edges
  for (let i = 0; i < count; i++) {
    sx = ((sx * 1664525 + 1013904223) >>> 0);
    sy = ((sy * 22695477 + 1) >>> 0);
    const x = pad + (sx / 4294967296) * (w - pad * 2);
    const y = pad + (sy / 4294967296) * (h - pad * 2);
    pts.push([x, y]);
  }
  return pts;
}

// ─── Palette picker ───────────────────────────────────────────────────────────
type Shape = (x: number, y: number, c: string, k: string) => React.ReactNode;
function draw(pts: [number, number][], shapes: Shape[], palette: string[]) {
  return pts.map(([x, y], i) => shapes[i % shapes.length](x, y, palette[i % palette.length], `s${i}`));
}

// ══════════════════════════════════════════════════════════════════════════════
// ANIMALS
// ══════════════════════════════════════════════════════════════════════════════
function AnimalsSvg({ w, h }: { w: number; h: number }) {
  const P = ["#FF4B8B","#FFB830","#4BFF91","#4BC8FF","#E04BFF","#FF6B4B","#B8FF4B","#4B8BFF","#FF4B4B","#4BFFDA"];
  const pts = useMemo(() => scatter(40, w, h, 3), [w, h]);
  const shapes: Shape[] = [
    // Bunny
    (x,y,c,k) => <G key={k} transform={`translate(${x-10},${y-12})`}>
      <Ellipse cx={10} cy={16} rx={8} ry={7} stroke={c} strokeWidth={1.5} fill="none"/>
      <Ellipse cx={5} cy={7} rx={4} ry={8} stroke={c} strokeWidth={1.5} fill="none"/>
      <Ellipse cx={15} cy={7} rx={4} ry={8} stroke={c} strokeWidth={1.5} fill="none"/>
      <Circle cx={7} cy={16} r={1.2} fill={c}/><Circle cx={13} cy={16} r={1.2} fill={c}/>
      <Path d={`M8 18 Q10 20 12 18`} stroke={c} strokeWidth={1.2} fill="none"/>
    </G>,
    // Mushroom
    (x,y,c,k) => <G key={k} transform={`translate(${x-10},${y-13})`}>
      <Path d="M2 14 Q2 4 10 2 Q18 4 18 14 Z" stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={10} y1={14} x2={10} y2={22} stroke={c} strokeWidth={1.5}/>
      <Ellipse cx={10} cy={22} rx={6} ry={2.5} stroke={c} strokeWidth={1.2} fill="none"/>
      <Circle cx={6} cy={8} r={1.8} fill={c}/><Circle cx={13} cy={6} r={1.5} fill={c}/><Circle cx={12} cy={12} r={1.2} fill={c}/>
    </G>,
    // Paw
    (x,y,c,k) => <G key={k}>
      <Ellipse cx={x} cy={y+2} rx={7} ry={5} stroke={c} strokeWidth={1.5} fill="none"/>
      <Circle cx={x-5} cy={y-3} r={2.5} stroke={c} strokeWidth={1.3} fill="none"/>
      <Circle cx={x} cy={y-5} r={2.5} stroke={c} strokeWidth={1.3} fill="none"/>
      <Circle cx={x+5} cy={y-3} r={2.5} stroke={c} strokeWidth={1.3} fill="none"/>
      <Circle cx={x-2} cy={y+3} r={1.2} fill={c}/><Circle cx={x+2} cy={y+3} r={1.2} fill={c}/>
    </G>,
    // Leaf
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x} ${y+10} Q${x-12} ${y} ${x-8} ${y-9} Q${x} ${y-14} ${x+8} ${y-9} Q${x+12} ${y} ${x} ${y+10} Z`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x} y1={y-12} x2={x} y2={y+10} stroke={c} strokeWidth={1}/>
      <Line x1={x} y1={y-2} x2={x-6} y2={y-6} stroke={c} strokeWidth={1}/>
      <Line x1={x} y1={y+3} x2={x+6} y2={y-1} stroke={c} strokeWidth={1}/>
    </G>,
    // Star 5pt
    (x,y,c,k) => <Path key={k}
      d={`M${x} ${y-11} L${x+3} ${y-4} L${x+10} ${y-4} L${x+4} ${y+1} L${x+6} ${y+8} L${x} ${y+4} L${x-6} ${y+8} L${x-4} ${y+1} L${x-10} ${y-4} L${x-3} ${y-4} Z`}
      stroke={c} strokeWidth={1.5} fill="none"
    />,
    // Flower
    (x,y,c,k) => <G key={k}>
      {[0,60,120,180,240,300].map(a => <Ellipse key={a} cx={x+9*Math.cos(a*Math.PI/180)} cy={y+9*Math.sin(a*Math.PI/180)} rx={4.5} ry={3} stroke={c} strokeWidth={1.3} fill="none" transform={`rotate(${a},${x+9*Math.cos(a*Math.PI/180)},${y+9*Math.sin(a*Math.PI/180)})`}/>)}
      <Circle cx={x} cy={y} r={3.5} stroke={c} strokeWidth={1.3} fill="none"/>
    </G>,
    // Fish
    (x,y,c,k) => <G key={k}>
      <Ellipse cx={x-2} cy={y} rx={10} ry={7} stroke={c} strokeWidth={1.5} fill="none"/>
      <Path d={`M${x+8} ${y} L${x+17} ${y-7} L${x+17} ${y+7} Z`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Circle cx={x-7} cy={y-2} r={1.8} fill={c}/>
    </G>,
    // Heart
    (x,y,c,k) => <Path key={k}
      d={`M${x} ${y+8} C${x-15} ${y-3} ${x-10} ${y-13} ${x} ${y-5} C${x+10} ${y-13} ${x+15} ${y-3} ${x} ${y+8} Z`}
      stroke={c} strokeWidth={1.5} fill="none"
    />,
    // Caterpillar
    (x,y,c,k) => <G key={k}>
      {[0,1,2,3].map(i => <Circle key={i} cx={x-15+i*10} cy={y} r={5} stroke={c} strokeWidth={1.3} fill="none"/>)}
      <Line x1={x+15} y1={y-5} x2={x+19} y2={y-10} stroke={c} strokeWidth={1.2}/>
      <Line x1={x+15} y1={y-3} x2={x+20} y2={y-7} stroke={c} strokeWidth={1.2}/>
    </G>,
    // Butterfly
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x} ${y} Q${x-14} ${y-10} ${x-16} ${y} Q${x-14} ${y+10} ${x} ${y}`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Path d={`M${x} ${y} Q${x+14} ${y-10} ${x+16} ${y} Q${x+14} ${y+10} ${x} ${y}`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x} y1={y-11} x2={x-3} y2={y-16} stroke={c} strokeWidth={1}/>
      <Line x1={x} y1={y-11} x2={x+3} y2={y-16} stroke={c} strokeWidth={1}/>
    </G>,
  ];
  return <Svg width={w} height={h}>{draw(pts, shapes, P)}</Svg>;
}

// ══════════════════════════════════════════════════════════════════════════════
// SPACE
// ══════════════════════════════════════════════════════════════════════════════
function SpaceSvg({ w, h }: { w: number; h: number }) {
  const P = ["#8B80FF","#E040FB","#40C4FF","#FF80AB","#FFD740","#69F0AE","#FF6E40","#80D8FF","#B388FF","#EEFF41"];
  const pts = useMemo(() => scatter(38, w, h, 7), [w, h]);
  const shapes: Shape[] = [
    // Rocket
    (x,y,c,k) => <G key={k} transform={`translate(${x-7},${y-14})`}>
      <Ellipse cx={7} cy={7} rx={5} ry={7} stroke={c} strokeWidth={1.5} fill="none"/>
      <Rect x={2} y={12} width={10} height={8} rx={2} stroke={c} strokeWidth={1.5} fill="none"/>
      <Path d="M2 18 L-2 24" stroke={c} strokeWidth={1.5}/><Path d="M12 18 L16 24" stroke={c} strokeWidth={1.5}/>
      <Circle cx={7} cy={8} r={2} stroke={c} strokeWidth={1.2} fill="none"/>
    </G>,
    // Planet+ring
    (x,y,c,k) => <G key={k}>
      <Circle cx={x} cy={y} r={9} stroke={c} strokeWidth={1.5} fill="none"/>
      <Ellipse cx={x} cy={y} rx={14} ry={4} stroke={c} strokeWidth={1.3} fill="none"/>
    </G>,
    // Star 5pt small
    (x,y,c,k) => <Path key={k}
      d={`M${x} ${y-9} L${x+3} ${y-3} L${x+9} ${y-3} L${x+4} ${y+1} L${x+5} ${y+8} L${x} ${y+4} L${x-5} ${y+8} L${x-4} ${y+1} L${x-9} ${y-3} L${x-3} ${y-3} Z`}
      stroke={c} strokeWidth={1.5} fill="none"
    />,
    // Satellite
    (x,y,c,k) => <G key={k} transform={`translate(${x-12},${y-6})`}>
      <Rect x={5} y={3} width={14} height={8} rx={2} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={0} y1={7} x2={5} y2={7} stroke={c} strokeWidth={1.5}/>
      <Line x1={19} y1={7} x2={24} y2={7} stroke={c} strokeWidth={1.5}/>
      <Rect x={-4} y={5} width={4} height={5} stroke={c} strokeWidth={1.3} fill="none"/>
      <Rect x={24} y={5} width={4} height={5} stroke={c} strokeWidth={1.3} fill="none"/>
    </G>,
    // UFO
    (x,y,c,k) => <G key={k}>
      <Ellipse cx={x} cy={y} rx={12} ry={5} stroke={c} strokeWidth={1.5} fill="none"/>
      <Ellipse cx={x} cy={y-4} rx={7} ry={5} stroke={c} strokeWidth={1.5} fill="none"/>
      <Circle cx={x-5} cy={y+2} r={1.5} fill={c}/><Circle cx={x} cy={y+3} r={1.5} fill={c}/><Circle cx={x+5} cy={y+2} r={1.5} fill={c}/>
    </G>,
    // Astronaut helmet
    (x,y,c,k) => <G key={k}>
      <Circle cx={x} cy={y} r={10} stroke={c} strokeWidth={1.5} fill="none"/>
      <Rect x={x-7} y={y-3} width={14} height={9} rx={3} stroke={c} strokeWidth={1.3} fill="none"/>
      <Line x1={x-10} y1={y+2} x2={x-14} y2={y+2} stroke={c} strokeWidth={1.5}/>
      <Line x1={x+10} y1={y+2} x2={x+14} y2={y+2} stroke={c} strokeWidth={1.5}/>
    </G>,
    // Comet
    (x,y,c,k) => <G key={k}>
      <Circle cx={x} cy={y} r={4} fill={c} opacity={0.9}/>
      <Line x1={x} y1={y} x2={x-18} y2={y-9} stroke={c} strokeWidth={1.5} opacity={0.6}/>
      <Line x1={x-2} y1={y+2} x2={x-19} y2={y-4} stroke={c} strokeWidth={1} opacity={0.3}/>
    </G>,
    // Star cluster (dots)
    (x,y,c,k) => <G key={k}>
      {[[0,0],[7,-4],[-7,-3],[4,7],[-5,6],[9,3],[-9,4]].map(([dx,dy],i) => <Circle key={i} cx={x+dx} cy={y+dy} r={i===0?2.5:1.2} fill={c} opacity={0.8}/>)}
    </G>,
    // Moon crescent
    (x,y,c,k) => <Path key={k}
      d={`M${x+7} ${y-10} A12 12 0 1 1 ${x+7} ${y+10} A8 8 0 1 0 ${x+7} ${y-10} Z`}
      stroke={c} strokeWidth={1.5} fill="none"
    />,
    // Space shuttle
    (x,y,c,k) => <G key={k} transform={`translate(${x-8},${y-12}) rotate(-30,8,12)`}>
      <Path d="M8 0 Q14 8 14 18 L2 18 Q2 8 8 0 Z" stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={2} y1={18} x2={-4} y2={22} stroke={c} strokeWidth={1.5}/>
      <Line x1={14} y1={18} x2={20} y2={22} stroke={c} strokeWidth={1.5}/>
    </G>,
  ];
  return <Svg width={w} height={h}>{draw(pts, shapes, P)}</Svg>;
}

// ══════════════════════════════════════════════════════════════════════════════
// SCIENCE
// ══════════════════════════════════════════════════════════════════════════════
function ScienceSvg({ w, h }: { w: number; h: number }) {
  const P = ["#76FF03","#CCFF90","#69F0AE","#B9F6CA","#FFD740","#40C4FF","#FF80AB","#EEFF41","#80FF80","#40FFD7"];
  const pts = useMemo(() => scatter(38, w, h, 11), [w, h]);
  const shapes: Shape[] = [
    (x,y,c,k) => <G key={k}>
      <Circle cx={x} cy={y} r={3} fill={c}/>
      <Ellipse cx={x} cy={y} rx={12} ry={5} stroke={c} strokeWidth={1.5} fill="none"/>
      <Ellipse cx={x} cy={y} rx={12} ry={5} stroke={c} strokeWidth={1.5} fill="none" transform={`rotate(60,${x},${y})`}/>
      <Ellipse cx={x} cy={y} rx={12} ry={5} stroke={c} strokeWidth={1.5} fill="none" transform={`rotate(120,${x},${y})`}/>
    </G>,
    (x,y,c,k) => <G key={k} transform={`translate(${x-8},${y-13})`}>
      <Path d="M5 2 L4 12 L0 22 L16 22 L12 12 L11 2 Z" stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={4} y1={6} x2={12} y2={6} stroke={c} strokeWidth={1.3}/>
      <Circle cx={6} cy={16} r={1.8} fill={c}/><Circle cx={11} cy={18} r={1.5} fill={c}/><Circle cx={5} cy={19} r={1} fill={c}/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Line x1={x-11} y1={y-7} x2={x+11} y2={y-7} stroke={c} strokeWidth={2}/>
      <Line x1={x-4} y1={y-7} x2={x-2} y2={y+9} stroke={c} strokeWidth={2}/>
      <Line x1={x+4} y1={y-7} x2={x+4} y2={y+9} stroke={c} strokeWidth={2}/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x-7} ${y-12} Q${x+7} ${y-6} ${x-7} ${y} Q${x+7} ${y+6} ${x-7} ${y+12}`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Path d={`M${x+7} ${y-12} Q${x-7} ${y-6} ${x+7} ${y} Q${x-7} ${y+6} ${x+7} ${y+12}`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x-7} y1={y-6} x2={x+7} y2={y-6} stroke={c} strokeWidth={1}/>
      <Line x1={x-7} y1={y+6} x2={x+7} y2={y+6} stroke={c} strokeWidth={1}/>
    </G>,
    (x,y,c,k) => <SvgText key={k} x={x-14} y={y+5} fill={c} fontSize={13} fontFamily="monospace">E=mc²</SvgText>,
    (x,y,c,k) => <G key={k} transform={`translate(${x-7},${y-12})`}>
      <Rect x={2} y={2} width={10} height={14} rx={2} stroke={c} strokeWidth={1.5} fill="none"/>
      <Ellipse cx={7} cy={16} rx={9} ry={3} stroke={c} strokeWidth={1.3} fill="none"/>
      <Line x1={7} y1={2} x2={7} y2={-2} stroke={c} strokeWidth={1.5}/>
      <Circle cx={7} cy={-4} r={3.5} stroke={c} strokeWidth={1.5} fill="none"/>
    </G>,
    (x,y,c,k) => <SvgText key={k} x={x-13} y={y+5} fill={c} fontSize={12} fontFamily="monospace">f(x)=x²</SvgText>,
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x-10} ${y-7} L${x-10} ${y+7} Q${x-10} ${y+14} ${x} ${y+14} Q${x+10} ${y+14} ${x+10} ${y+7} L${x+10} ${y-7}`} stroke={c} strokeWidth={2} fill="none"/>
      <Line x1={x-14} y1={y-7} x2={x-6} y2={y-7} stroke={c} strokeWidth={3}/>
      <Line x1={x+6} y1={y-7} x2={x+14} y2={y-7} stroke={c} strokeWidth={3}/>
    </G>,
    (x,y,c,k) => <SvgText key={k} x={x-9} y={y+5} fill={c} fontSize={12} fontFamily="monospace">x²+y²</SvgText>,
    (x,y,c,k) => <G key={k}>
      <Circle cx={x} cy={y} r={10} stroke={c} strokeWidth={1.5} fill="none"/>
      <Circle cx={x} cy={y} r={6} stroke={c} strokeWidth={1} fill="none"/>
      <Line x1={x-10} y1={y} x2={x+10} y2={y} stroke={c} strokeWidth={1}/>
      <Line x1={x} y1={y-10} x2={x} y2={y+10} stroke={c} strokeWidth={1}/>
    </G>,
  ];
  return <Svg width={w} height={h}>{draw(pts, shapes, P)}</Svg>;
}

// ══════════════════════════════════════════════════════════════════════════════
// GAMING
// ══════════════════════════════════════════════════════════════════════════════
function GamingSvg({ w, h }: { w: number; h: number }) {
  const P = ["#40C4FF","#FF6E40","#EEFF41","#FF80AB","#B388FF","#69F0AE","#FFD740","#80D8FF","#FF4081","#B3FF4B"];
  const pts = useMemo(() => scatter(38, w, h, 13), [w, h]);
  const shapes: Shape[] = [
    (x,y,c,k) => <G key={k} transform={`translate(${x-16},${y-9})`}>
      <Path d="M3 9 Q3 0 7 0 L25 0 Q29 0 29 9 L27 16 Q25 20 21 20 L18 20 Q17 17 17 17 L15 17 Q15 20 13 20 L10 20 Q7 20 5 16 Z" stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={7} y1={9} x2={13} y2={9} stroke={c} strokeWidth={1.5}/>
      <Line x1={10} y1={6} x2={10} y2={12} stroke={c} strokeWidth={1.5}/>
      <Circle cx={21} cy={7} r={2} fill={c}/><Circle cx={25} cy={10} r={2} fill={c}/>
      <Circle cx={21} cy={13} r={2} fill={c}/><Circle cx={17} cy={10} r={2} fill={c}/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Rect x={x-11} y={y+2} width={22} height={12} rx={5} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x} y1={y+2} x2={x} y2={y-11} stroke={c} strokeWidth={2}/>
      <Circle cx={x} cy={y-13} r={4.5} stroke={c} strokeWidth={1.5} fill="none"/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x} ${y} L${x+13} ${y-8} A14 14 0 1 0 ${x+13} ${y+8} Z`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Circle cx={x+3} cy={y-5} r={1.8} fill={c}/>
      {[1,2,3].map(i => <Circle key={i} cx={x+19+i*9} cy={y} r={2.5} fill={c} opacity={0.8}/>)}
    </G>,
    (x,y,c,k) => <G key={k} transform={`translate(${x-11},${y-9})`}>
      <Rect x={4} y={0} width={14} height={12} rx={2} stroke={c} strokeWidth={1.5} fill="none"/>
      <Rect x={0} y={3} width={4} height={6} rx={1} stroke={c} strokeWidth={1.3} fill="none"/>
      <Rect x={18} y={3} width={4} height={6} rx={1} stroke={c} strokeWidth={1.3} fill="none"/>
      <Circle cx={8} cy={4} r={1.8} fill={c}/><Circle cx={14} cy={4} r={1.8} fill={c}/>
      <Line x1={4} y1={12} x2={0} y2={18} stroke={c} strokeWidth={1.3}/>
      <Line x1={18} y1={12} x2={22} y2={18} stroke={c} strokeWidth={1.3}/>
    </G>,
    (x,y,c,k) => <SvgText key={k} x={x-10} y={y+5} fill={c} fontSize={14} fontFamily="monospace">1UP</SvgText>,
    (x,y,c,k) => <G key={k}>
      <Circle cx={x} cy={y} r={11} stroke={c} strokeWidth={1.5} fill="none"/>
      <SvgText x={x-5} y={y+5} fill={c} fontSize={13} fontFamily="monospace">$</SvgText>
    </G>,
    (x,y,c,k) => <Path key={k}
      d={`M${x+3} ${y-12} L${x-5} ${y+2} L${x+2} ${y+2} L${x-4} ${y+12} L${x+7} ${y-2} L${x} ${y-2} Z`}
      stroke={c} strokeWidth={1.5} fill="none"
    />,
    (x,y,c,k) => <Path key={k}
      d={`M${x} ${y+7} C${x-14} ${y-3} ${x-9} ${y-12} ${x} ${y-5} C${x+9} ${y-12} ${x+14} ${y-3} ${x} ${y+7} Z`}
      stroke={c} strokeWidth={1.5} fill="none"
    />,
    (x,y,c,k) => <G key={k}>
      <Circle cx={x} cy={y} r={10} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x-10} y1={y} x2={x+10} y2={y} stroke={c} strokeWidth={1}/>
      <Circle cx={x-5} cy={y-3} r={2.5} stroke={c} strokeWidth={1.5} fill="none"/>
      <Circle cx={x+5} cy={y+3} r={2.5} stroke={c} strokeWidth={1.5} fill="none"/>
    </G>,
    (x,y,c,k) => <SvgText key={k} x={x-16} y={y+5} fill={c} fontSize={11} fontFamily="monospace">SCORE:99</SvgText>,
  ];
  return <Svg width={w} height={h}>{draw(pts, shapes, P)}</Svg>;
}

// ══════════════════════════════════════════════════════════════════════════════
// FLOWERS
// ══════════════════════════════════════════════════════════════════════════════
function FlowersSvg({ w, h }: { w: number; h: number }) {
  const P = ["#FF4B8B","#FFD740","#69F0AE","#FF80AB","#B388FF","#FF6E40","#4BC8FF","#CCFF90","#FF80D5","#A0FF80"];
  const pts = useMemo(() => scatter(42, w, h, 5), [w, h]);
  const shapes: Shape[] = [
    // Sunflower
    (x,y,c,k) => <G key={k}>
      {[0,30,60,90,120,150,180,210,240,270,300,330].map(a => <Ellipse key={a} cx={x+11*Math.cos(a*Math.PI/180)} cy={y+11*Math.sin(a*Math.PI/180)} rx={4} ry={2.5} stroke={c} strokeWidth={1.3} fill="none" transform={`rotate(${a},${x+11*Math.cos(a*Math.PI/180)},${y+11*Math.sin(a*Math.PI/180)})`}/>)}
      <Circle cx={x} cy={y} r={5} stroke={c} strokeWidth={1.3} fill="none"/>
    </G>,
    // Tulip
    (x,y,c,k) => <G key={k} transform={`translate(${x-7},${y-14})`}>
      <Path d="M7 14 Q0 9 2 2 Q7 -3 7 4 Q7 -3 12 2 Q14 9 7 14 Z" stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={7} y1={14} x2={7} y2={24} stroke={c} strokeWidth={1.8}/>
      <Path d="M7 20 Q3 16 0 18" stroke={c} strokeWidth={1.3} fill="none"/>
    </G>,
    // Daisy
    (x,y,c,k) => <G key={k}>
      {[0,45,90,135,180,225,270,315].map(a => <Ellipse key={a} cx={x+8*Math.cos(a*Math.PI/180)} cy={y+8*Math.sin(a*Math.PI/180)} rx={3.5} ry={2} stroke={c} strokeWidth={1.3} fill="none" transform={`rotate(${a},${x+8*Math.cos(a*Math.PI/180)},${y+8*Math.sin(a*Math.PI/180)})`}/>)}
      <Circle cx={x} cy={y} r={3.5} fill={c} opacity={0.8}/>
    </G>,
    // Rose bud
    (x,y,c,k) => <G key={k} transform={`translate(${x-8},${y-12})`}>
      <Path d="M8 0 Q3 4 3 9 Q3 16 8 18 Q13 16 13 9 Q13 4 8 0 Z" stroke={c} strokeWidth={1.5} fill="none"/>
      <Path d="M8 3 Q5 7 5 11" stroke={c} strokeWidth={1} fill="none"/>
      <Line x1={8} y1={18} x2={8} y2={28} stroke={c} strokeWidth={1.8}/>
      <Path d="M8 23 Q4 20 2 22" stroke={c} strokeWidth={1.3} fill="none"/>
    </G>,
    // 4-petal
    (x,y,c,k) => <G key={k}>
      <Ellipse cx={x} cy={y-9} rx={4.5} ry={7} stroke={c} strokeWidth={1.5} fill="none"/>
      <Ellipse cx={x} cy={y+9} rx={4.5} ry={7} stroke={c} strokeWidth={1.5} fill="none"/>
      <Ellipse cx={x-9} cy={y} rx={7} ry={4.5} stroke={c} strokeWidth={1.5} fill="none"/>
      <Ellipse cx={x+9} cy={y} rx={7} ry={4.5} stroke={c} strokeWidth={1.5} fill="none"/>
      <Circle cx={x} cy={y} r={3.5} fill={c}/>
    </G>,
    // Clover
    (x,y,c,k) => <G key={k}>
      <Circle cx={x} cy={y-7} r={5.5} stroke={c} strokeWidth={1.5} fill="none"/>
      <Circle cx={x-7} cy={y+2} r={5.5} stroke={c} strokeWidth={1.5} fill="none"/>
      <Circle cx={x+7} cy={y+2} r={5.5} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x} y1={y+5} x2={x} y2={y+15} stroke={c} strokeWidth={1.5}/>
    </G>,
    // Butterfly
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x} ${y} Q${x-13} ${y-10} ${x-15} ${y} Q${x-13} ${y+10} ${x} ${y}`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Path d={`M${x} ${y} Q${x+13} ${y-10} ${x+15} ${y} Q${x+13} ${y+10} ${x} ${y}`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x} y1={y-10} x2={x-3} y2={y-15} stroke={c} strokeWidth={1}/>
      <Line x1={x} y1={y-10} x2={x+3} y2={y-15} stroke={c} strokeWidth={1}/>
    </G>,
    // Leaf
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x} ${y+11} Q${x-12} ${y} ${x-9} ${y-9} Q${x} ${y-15} ${x+9} ${y-9} Q${x+12} ${y} ${x} ${y+11} Z`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x} y1={y-13} x2={x} y2={y+11} stroke={c} strokeWidth={1}/>
    </G>,
    // Cherry
    (x,y,c,k) => <G key={k}>
      <Circle cx={x-5} cy={y+6} r={5} stroke={c} strokeWidth={1.5} fill="none"/>
      <Circle cx={x+5} cy={y+6} r={5} stroke={c} strokeWidth={1.5} fill="none"/>
      <Path d={`M${x-5} ${y+1} Q${x-5} ${y-6} ${x} ${y-10} Q${x+5} ${y-6} ${x+5} ${y+1}`} stroke={c} strokeWidth={1.5} fill="none"/>
    </G>,
    // Star sparkle
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x} ${y-12} Q${x+2} ${y-2} ${x+12} ${y} Q${x+2} ${y+2} ${x} ${y+12} Q${x-2} ${y+2} ${x-12} ${y} Q${x-2} ${y-2} ${x} ${y-12} Z`} stroke={c} strokeWidth={1.5} fill="none"/>
    </G>,
  ];
  return <Svg width={w} height={h}>{draw(pts, shapes, P)}</Svg>;
}

// ══════════════════════════════════════════════════════════════════════════════
// FANTASY
// ══════════════════════════════════════════════════════════════════════════════
function FantasySvg({ w, h }: { w: number; h: number }) {
  const P = ["#FF80AB","#E040FB","#FFD740","#B388FF","#FF4B8B","#40C4FF","#EEFF41","#FF6E40","#80FFFF","#FF80FF"];
  const pts = useMemo(() => scatter(38, w, h, 17), [w, h]);
  const shapes: Shape[] = [
    (x,y,c,k) => <G key={k} transform={`translate(${x-13},${y-9})`}>
      <Path d="M0 16 L0 5 L6 11 L13 0 L20 11 L26 5 L26 16 Z" stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={0} y1={16} x2={26} y2={16} stroke={c} strokeWidth={1.5}/>
      <Circle cx={13} cy={3} r={2} fill={c}/><Circle cx={2} cy={8} r={1.5} fill={c}/><Circle cx={24} cy={8} r={1.5} fill={c}/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Line x1={x-11} y1={y+11} x2={x+11} y2={y-11} stroke={c} strokeWidth={2}/>
      <Path d={`M${x+11} ${y-11} L${x+7} ${y-17} L${x+15} ${y-13} L${x+9} ${y-19} L${x+17} ${y-15} L${x+13} ${y-21}`} stroke={c} strokeWidth={1.5} fill="none"/>
      {[[5,-5],[0,-10],[10,-3]].map(([dx,dy],i) => <Circle key={i} cx={x+dx} cy={y+dy} r={1.3} fill={c}/>)}
    </G>,
    (x,y,c,k) => <G key={k}>
      {[0,45,90,135,180,225,270,315].map(a => <Line key={a} x1={x} y1={y} x2={x+13*Math.cos(a*Math.PI/180)} y2={y+13*Math.sin(a*Math.PI/180)} stroke={c} strokeWidth={a%90===0?2:1.5}/>)}
      <Circle cx={x} cy={y} r={2.5} fill={c}/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x} ${y-13} L${x+11} ${y-4} L${x} ${y+13} L${x-11} ${y-4} Z`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x-11} y1={y-4} x2={x+11} y2={y-4} stroke={c} strokeWidth={1}/>
      <Line x1={x} y1={y-13} x2={x} y2={y-4} stroke={c} strokeWidth={1}/>
    </G>,
    (x,y,c,k) => <G key={k} transform={`rotate(45,${x},${y})`}>
      <Line x1={x} y1={y-16} x2={x} y2={y+11} stroke={c} strokeWidth={2}/>
      <Line x1={x-9} y1={y+3} x2={x+9} y2={y+3} stroke={c} strokeWidth={2}/>
      <Path d={`M${x-2} ${y+11} L${x} ${y+17} L${x+2} ${y+11}`} stroke={c} strokeWidth={1.5} fill="none"/>
    </G>,
    (x,y,c,k) => <Path key={k} d={`M${x+7} ${y-11} A12 12 0 1 1 ${x+7} ${y+11} A8 8 0 1 0 ${x+7} ${y-11} Z`} stroke={c} strokeWidth={1.5} fill="none"/>,
    (x,y,c,k) => <G key={k} transform={`translate(${x-9},${y-14})`}>
      <Rect x={2} y={7} width={14} height={20} stroke={c} strokeWidth={1.5} fill="none"/>
      <Rect x={0} y={3} width={3} height={6} stroke={c} strokeWidth={1.5} fill="none"/>
      <Rect x={7} y={0} width={4} height={5} stroke={c} strokeWidth={1.5} fill="none"/>
      <Rect x={15} y={3} width={3} height={6} stroke={c} strokeWidth={1.5} fill="none"/>
      <Rect x={6} y={18} width={6} height={9} stroke={c} strokeWidth={1.3} fill="none"/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x} ${y-14} Q${x+3} ${y-3} ${x+14} ${y} Q${x+3} ${y+3} ${x} ${y+14} Q${x-3} ${y+3} ${x-14} ${y} Q${x-3} ${y-3} ${x} ${y-14} Z`} stroke={c} strokeWidth={1.5} fill="none"/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Circle cx={x} cy={y} r={9} stroke={c} strokeWidth={1.5} fill="none"/>
      {[0,60,120,180,240,300].map(a => <Line key={a} x1={x+9*Math.cos(a*Math.PI/180)} y1={y+9*Math.sin(a*Math.PI/180)} x2={x+14*Math.cos(a*Math.PI/180)} y2={y+14*Math.sin(a*Math.PI/180)} stroke={c} strokeWidth={1.5}/>)}
    </G>,
    (x,y,c,k) => <Path key={k}
      d={`M${x} ${y+9} C${x-16} ${y-4} ${x-11} ${y-14} ${x} ${y-6} C${x+11} ${y-14} ${x+16} ${y-4} ${x} ${y+9} Z`}
      stroke={c} strokeWidth={1.5} fill="none"
    />,
  ];
  return <Svg width={w} height={h}>{draw(pts, shapes, P)}</Svg>;
}

// ══════════════════════════════════════════════════════════════════════════════
// SEA
// ══════════════════════════════════════════════════════════════════════════════
function SeaSvg({ w, h }: { w: number; h: number }) {
  const P = ["#40C4FF","#80D8FF","#69F0AE","#B9F6CA","#E040FB","#FFD740","#FF80AB","#4BFFFF","#80FFDA","#40FFAB"];
  const pts = useMemo(() => scatter(38, w, h, 19), [w, h]);
  const shapes: Shape[] = [
    (x,y,c,k) => <G key={k}>
      <Ellipse cx={x-2} cy={y} rx={11} ry={7} stroke={c} strokeWidth={1.5} fill="none"/>
      <Path d={`M${x+9} ${y} L${x+18} ${y-7} L${x+18} ${y+7} Z`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Circle cx={x-7} cy={y-2} r={1.8} fill={c}/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Circle cx={x} cy={y-13} r={5.5} stroke={c} strokeWidth={1.5} fill="none"/>
      <Path d={`M${x} ${y-7} Q${x+8} ${y} ${x+6} ${y+8} Q${x+4} ${y+15} ${x} ${y+15} Q${x-4} ${y+15} ${x-4} ${y+9}`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x-5} y1={y-11} x2={x-13} y2={y-15} stroke={c} strokeWidth={1.3}/>
      <Line x1={x+4} y1={y-4} x2={x+12} y2={y-2} stroke={c} strokeWidth={1}/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x} ${y+9} L${x-13} ${y-7} Q${x} ${y-14} ${x+13} ${y-7} Z`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x} y1={y+9} x2={x} y2={y-14} stroke={c} strokeWidth={1}/>
      <Line x1={x} y1={y+9} x2={x-6} y2={y-3} stroke={c} strokeWidth={1}/>
      <Line x1={x} y1={y+9} x2={x+6} y2={y-3} stroke={c} strokeWidth={1}/>
    </G>,
    (x,y,c,k) => <G key={k}>
      {[90,162,234,306,18].map((a,i) => <Path key={i}
        d={`M${x} ${y} L${x+13*Math.cos((a-9)*Math.PI/180)} ${y+13*Math.sin((a-9)*Math.PI/180)} Q${x+15*Math.cos(a*Math.PI/180)} ${y+15*Math.sin(a*Math.PI/180)} ${x+13*Math.cos((a+9)*Math.PI/180)} ${y+13*Math.sin((a+9)*Math.PI/180)} Z`}
        stroke={c} strokeWidth={1.5} fill="none"
      />)}
    </G>,
    (x,y,c,k) => <G key={k}>
      <Circle cx={x} cy={y} r={7} stroke={c} strokeWidth={1.5} fill="none"/>
      <Circle cx={x+9} cy={y-5} r={4.5} stroke={c} strokeWidth={1.3} fill="none"/>
      <Circle cx={x-7} cy={y-7} r={3.5} stroke={c} strokeWidth={1.3} fill="none"/>
      <Circle cx={x+5} cy={y+7} r={2.5} stroke={c} strokeWidth={1.2} fill="none"/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Ellipse cx={x} cy={y} rx={9} ry={6} stroke={c} strokeWidth={1.5} fill="none"/>
      <Path d={`M${x-9} ${y-2} Q${x-17} ${y-9} ${x-13} ${y+4}`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Path d={`M${x+9} ${y-2} Q${x+17} ${y-9} ${x+13} ${y+4}`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Circle cx={x-3} cy={y-1} r={1.8} fill={c}/><Circle cx={x+3} cy={y-1} r={1.8} fill={c}/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Circle cx={x} cy={y-9} r={3.5} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x} y1={y-5} x2={x} y2={y+11} stroke={c} strokeWidth={2}/>
      <Line x1={x-9} y1={y-1} x2={x+9} y2={y-1} stroke={c} strokeWidth={1.5}/>
      <Path d={`M${x-9} ${y+11} Q${x-13} ${y+5} ${x-9} ${y+1}`} stroke={c} strokeWidth={1.3} fill="none"/>
      <Path d={`M${x+9} ${y+11} Q${x+13} ${y+5} ${x+9} ${y+1}`} stroke={c} strokeWidth={1.3} fill="none"/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x-13} ${y-3} Q${x} ${y-14} ${x+13} ${y-3} L${x+13} ${y+7} L${x-13} ${y+7} Z`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Path d={`M${x-8} ${y-3} Q${x} ${y-8} ${x+8} ${y-3}`} stroke={c} strokeWidth={1} fill="none"/>
      <Line x1={x-13} y1={y+2} x2={x+13} y2={y+2} stroke={c} strokeWidth={1}/>
    </G>,
    (x,y,c,k) => <G key={k}>
      {[[-10,0],[0,-7],[10,0],[7,8],[-7,8]].map(([dx,dy],i) => <Circle key={i} cx={x+dx} cy={y+dy} r={3} stroke={c} strokeWidth={1.3} fill="none"/>)}
    </G>,
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x-11} ${y+5} Q${x-11} ${y-5} ${x} ${y-5} Q${x+11} ${y-5} ${x+11} ${y+5}`} stroke={c} strokeWidth={2} strokeLinecap="round" fill="none"/>
      <Path d={`M${x-7} ${y+3} Q${x-7} ${y-3} ${x} ${y-3} Q${x+7} ${y-3} ${x+7} ${y+3}`} stroke={c} strokeWidth={1.5} strokeLinecap="round" fill="none"/>
    </G>,
  ];
  return <Svg width={w} height={h}>{draw(pts, shapes, P)}</Svg>;
}

// ══════════════════════════════════════════════════════════════════════════════
// FOOD
// ══════════════════════════════════════════════════════════════════════════════
function FoodSvg({ w, h }: { w: number; h: number }) {
  const P = ["#FFD740","#FF6E40","#69F0AE","#FF80AB","#40C4FF","#EEFF41","#FF4B8B","#B388FF","#FFB830","#80FF80"];
  const pts = useMemo(() => scatter(38, w, h, 23), [w, h]);
  const shapes: Shape[] = [
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x} ${y-13} L${x-11} ${y+11} L${x+11} ${y+11} Z`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x-11} y1={y+11} x2={x+11} y2={y+11} stroke={c} strokeWidth={1.5}/>
      <Circle cx={x-3} cy={y+2} r={1.8} fill={c}/><Circle cx={x+4} cy={y} r={1.8} fill={c}/><Circle cx={x} cy={y+7} r={1.8} fill={c}/>
    </G>,
    (x,y,c,k) => <G key={k} transform={`translate(${x-9},${y-11})`}>
      <Path d="M2 6 L4 22 L14 22 L16 6 Z" stroke={c} strokeWidth={1.5} fill="none"/>
      <Path d="M2 8 L0 8 Q-4 8 -4 14 Q-4 18 0 18 L2 18" stroke={c} strokeWidth={1.5} fill="none"/>
      <Path d="M5 0 Q3 -3 5 -5" stroke={c} strokeWidth={1.5} fill="none"/>
      <Path d="M9 0 Q7 -3 9 -5" stroke={c} strokeWidth={1.5} fill="none"/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x} ${y+11} Q${x-15} ${y+7} ${x-13} ${y-3} Q${x-11} ${y-13} ${x} ${y-9} Q${x+11} ${y-13} ${x+13} ${y-3} Q${x+15} ${y+7} ${x} ${y+11} Z`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x} y1={y-9} x2={x+2} y2={y-17} stroke={c} strokeWidth={1.5}/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Circle cx={x} cy={y} r={12} stroke={c} strokeWidth={1.5} fill="none"/>
      <Circle cx={x} cy={y} r={5} stroke={c} strokeWidth={1.3} fill="none"/>
      <Circle cx={x-5} cy={y-8} r={1.8} fill={c}/><Circle cx={x+5} cy={y-8} r={1.8} fill={c}/><Circle cx={x+9} cy={y+2} r={1.8} fill={c}/>
    </G>,
    (x,y,c,k) => <G key={k} transform={`translate(${x-7},${y-14})`}>
      <Path d="M0 12 L7 26 L14 12 Z" stroke={c} strokeWidth={1.5} fill="none"/>
      <Ellipse cx={7} cy={8} rx={7} ry={9} stroke={c} strokeWidth={1.5} fill="none"/>
      <Path d="M2 5 Q7 2 12 5" stroke={c} strokeWidth={1} fill="none"/>
    </G>,
    (x,y,c,k) => <G key={k} transform={`translate(${x-13},${y-9})`}>
      <Path d="M2 4 Q13 -2 24 4 L26 8 L0 8 Z" stroke={c} strokeWidth={1.5} fill="none"/>
      <Rect x={0} y={8} width={26} height={5} rx={1} stroke={c} strokeWidth={1.3} fill="none"/>
      <Path d="M0 13 Q4 17 8 13 Q12 9 16 13 Q20 17 24 13 L26 13" stroke={c} strokeWidth={1.3} fill="none"/>
      <Rect x={0} y={17} width={26} height={4} rx={2} stroke={c} strokeWidth={1.3} fill="none"/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x} ${y+13} Q${x-11} ${y+4} ${x-9} ${y-5} Q${x-5} ${y-13} ${x} ${y-9} Q${x+5} ${y-13} ${x+9} ${y-5} Q${x+11} ${y+4} ${x} ${y+13} Z`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x} y1={y-9} x2={x} y2={y-17} stroke={c} strokeWidth={1.5}/>
      {[[-3,0],[0,-4],[4,2],[-2,6],[3,8]].map(([dx,dy],i) => <Circle key={i} cx={x+dx} cy={y+dy} r={1.3} fill={c}/>)}
    </G>,
    (x,y,c,k) => <G key={k}>
      <Circle cx={x} cy={y-7} r={9} stroke={c} strokeWidth={1.5} fill="none"/>
      <Path d={`M${x-5} ${y-12} Q${x} ${y-16} ${x+5} ${y-12}`} stroke={c} strokeWidth={1.3} fill="none"/>
      <Line x1={x} y1={y+2} x2={x} y2={y+16} stroke={c} strokeWidth={2}/>
    </G>,
    (x,y,c,k) => <G key={k} transform={`translate(${x-10},${y-10})`}>
      <Path d="M10 20 Q0 14 2 6 Q10 0 18 6 Q20 14 10 20 Z" stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={10} y1={20} x2={10} y2={28} stroke={c} strokeWidth={2}/>
      {[[-4,8],[4,6],[0,14]].map(([dx,dy],i) => <Circle key={i} cx={10+dx} cy={dy} r={1.8} fill={c}/>)}
    </G>,
    (x,y,c,k) => <G key={k}>
      <Rect x={x-12} y={y-8} width={24} height={16} rx={4} stroke={c} strokeWidth={1.5} fill="none"/>
      <Circle cx={x} cy={y} r={5} stroke={c} strokeWidth={1.3} fill="none"/>
      <Line x1={x-4} y1={y} x2={x+4} y2={y} stroke={c} strokeWidth={1}/>
      <Line x1={x} y1={y-4} x2={x} y2={y+4} stroke={c} strokeWidth={1}/>
    </G>,
  ];
  return <Svg width={w} height={h}>{draw(pts, shapes, P)}</Svg>;
}

// ══════════════════════════════════════════════════════════════════════════════
// MUSIC
// ══════════════════════════════════════════════════════════════════════════════
function MusicSvg({ w, h }: { w: number; h: number }) {
  const P = ["#FF6E40","#FFD740","#FF4B8B","#E040FB","#40C4FF","#69F0AE","#FF80AB","#B388FF","#FFAB40","#E040D0"];
  const pts = useMemo(() => scatter(38, w, h, 29), [w, h]);
  const shapes: Shape[] = [
    (x,y,c,k) => <G key={k}>
      <Line x1={x+7} y1={y-13} x2={x+7} y2={y+4} stroke={c} strokeWidth={2}/>
      <Ellipse cx={x+3} cy={y+5} rx={5.5} ry={3.5} stroke={c} strokeWidth={1.5} fill="none" transform={`rotate(-20,${x+3},${y+5})`}/>
      <Path d={`M${x+7} ${y-13} L${x+18} ${y-18} L${x+18} ${y-6} L${x+7} ${y-2}`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Ellipse cx={x+14} cy={y-4} rx={5.5} ry={3.5} stroke={c} strokeWidth={1.5} fill="none" transform={`rotate(-20,${x+14},${y-4})`}/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x-11} ${y+4} Q${x-11} ${y-13} ${x} ${y-13} Q${x+11} ${y-13} ${x+11} ${y+4}`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Rect x={x-15} y={y+4} width={7} height={11} rx={3} stroke={c} strokeWidth={1.5} fill="none"/>
      <Rect x={x+8} y={y+4} width={7} height={11} rx={3} stroke={c} strokeWidth={1.5} fill="none"/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Ellipse cx={x} cy={y+5} rx={9} ry={11} stroke={c} strokeWidth={1.5} fill="none"/>
      <Ellipse cx={x} cy={y-1} rx={6} ry={7} stroke={c} strokeWidth={1.3} fill="none"/>
      <Line x1={x} y1={y-8} x2={x} y2={y-22} stroke={c} strokeWidth={2}/>
      <Rect x={x-5} y={y-24} width={10} height={5} rx={1} stroke={c} strokeWidth={1.5} fill="none"/>
      <Circle cx={x} cy={y+2} r={3.5} stroke={c} strokeWidth={1} fill="none"/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Circle cx={x} cy={y} r={12} stroke={c} strokeWidth={1.5} fill="none"/>
      <Circle cx={x} cy={y} r={8} stroke={c} strokeWidth={0.8} fill="none"/>
      <Circle cx={x} cy={y} r={4} stroke={c} strokeWidth={0.8} fill="none"/>
      <Circle cx={x} cy={y} r={1.8} fill={c}/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Rect x={x-5} y={y-13} width={10} height={15} rx={5} stroke={c} strokeWidth={1.5} fill="none"/>
      <Path d={`M${x-9} ${y+2} Q${x-9} ${y+13} ${x} ${y+13} Q${x+9} ${y+13} ${x+9} ${y+2}`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x} y1={y+13} x2={x} y2={y+20} stroke={c} strokeWidth={1.5}/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Line x1={x+5} y1={y-14} x2={x+5} y2={y+2} stroke={c} strokeWidth={2}/>
      <Ellipse cx={x+1} cy={y+4} rx={5} ry={3.5} stroke={c} strokeWidth={1.5} fill="none" transform={`rotate(-20,${x+1},${y+4})`}/>
      <Line x1={x+5} y1={y-14} x2={x+17} y2={y-18} stroke={c} strokeWidth={1.5}/>
    </G>,
    (x,y,c,k) => <G key={k} transform={`translate(${x-14},${y-9})`}>
      {[0,7,14,21,28].map(i => <Rect key={i} x={i} y={0} width={6} height={18} stroke={c} strokeWidth={1.3} fill="none"/>)}
      {[5,12,19,26].map(i => <Rect key={`b${i}`} x={i} y={0} width={4} height={11} rx={1} stroke={c} strokeWidth={1} fill="none"/>)}
    </G>,
    (x,y,c,k) => <G key={k}>
      <Ellipse cx={x} cy={y-5} rx={12} ry={5} stroke={c} strokeWidth={1.5} fill="none"/>
      <Rect x={x-12} y={y-5} width={24} height={12} stroke={c} strokeWidth={1.5} fill="none"/>
      <Ellipse cx={x} cy={y+7} rx={12} ry={5} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x-7} y1={y-16} x2={x-2} y2={y-11} stroke={c} strokeWidth={2}/>
      <Line x1={x+7} y1={y-16} x2={x+2} y2={y-11} stroke={c} strokeWidth={2}/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x-12} ${y+2} Q${x-12} ${y-12} ${x} ${y-12} Q${x+12} ${y-12} ${x+12} ${y+2}`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x-14} y1={y+2} x2={x+14} y2={y+2} stroke={c} strokeWidth={2}/>
      <Circle cx={x} cy={y+6} r={3} fill={c}/>
    </G>,
    (x,y,c,k) => <SvgText key={k} x={x-10} y={y+5} fill={c} fontSize={18}>🎵</SvgText>,
  ];
  return <Svg width={w} height={h}>{draw(pts, shapes, P)}</Svg>;
}

// ══════════════════════════════════════════════════════════════════════════════
// WINTER
// ══════════════════════════════════════════════════════════════════════════════
function WinterSvg({ w, h }: { w: number; h: number }) {
  const P = ["#80D8FF","#E1F5FE","#B3E5FC","#4BC8FF","#E040FB","#FFD740","#B388FF","#40C4FF","#80FFFF","#BFFFFF"];
  const pts = useMemo(() => scatter(38, w, h, 31), [w, h]);
  const shapes: Shape[] = [
    // Snowflake
    (x,y,c,k) => <G key={k}>
      {[0,60,120,180,240,300].map(a => {
        const rad = a*Math.PI/180;
        const x2=x+14*Math.cos(rad), y2=y+14*Math.sin(rad);
        const mx=x+7*Math.cos(rad), my=y+7*Math.sin(rad);
        const px=4*Math.cos((a+90)*Math.PI/180), py=4*Math.sin((a+90)*Math.PI/180);
        return <G key={a}><Line x1={x} y1={y} x2={x2} y2={y2} stroke={c} strokeWidth={1.5}/><Line x1={mx-px} y1={my-py} x2={mx+px} y2={my+py} stroke={c} strokeWidth={1}/></G>;
      })}
      <Circle cx={x} cy={y} r={2} fill={c}/>
    </G>,
    // Snowman
    (x,y,c,k) => <G key={k}>
      <Circle cx={x} cy={y+7} r={8} stroke={c} strokeWidth={1.5} fill="none"/>
      <Circle cx={x} cy={y-6} r={5.5} stroke={c} strokeWidth={1.5} fill="none"/>
      <Circle cx={x} cy={y-18} r={4} stroke={c} strokeWidth={1.5} fill="none"/>
      <Circle cx={x-1.5} cy={y-19} r={1.2} fill={c}/><Circle cx={x+1.5} cy={y-19} r={1.2} fill={c}/>
      <Line x1={x-4} y1={y-16} x2={x+4} y2={y-16} stroke={c} strokeWidth={1.3}/>
      <Line x1={x-8} y1={y-4} x2={x-14} y2={y+2} stroke={c} strokeWidth={1.5}/>
      <Line x1={x+8} y1={y-4} x2={x+14} y2={y+2} stroke={c} strokeWidth={1.5}/>
    </G>,
    // Gift
    (x,y,c,k) => <G key={k} transform={`translate(${x-11},${y-11})`}>
      <Rect x={0} y={5} width={22} height={17} stroke={c} strokeWidth={1.5} fill="none"/>
      <Rect x={0} y={2} width={22} height={5} stroke={c} strokeWidth={1.3} fill="none"/>
      <Line x1={11} y1={2} x2={11} y2={22} stroke={c} strokeWidth={1.3}/>
      <Path d="M11 2 Q7 -4 3 -2 Q0 0 3 4 Q7 6 11 2 Z" stroke={c} strokeWidth={1.3} fill="none"/>
      <Path d="M11 2 Q15 -4 19 -2 Q22 0 19 4 Q15 6 11 2 Z" stroke={c} strokeWidth={1.3} fill="none"/>
    </G>,
    // Ice crystal
    (x,y,c,k) => <G key={k}>
      <Line x1={x-9} y1={y} x2={x+9} y2={y} stroke={c} strokeWidth={2}/>
      <Line x1={x} y1={y-9} x2={x} y2={y+9} stroke={c} strokeWidth={2}/>
      <Line x1={x-6} y1={y-6} x2={x+6} y2={y+6} stroke={c} strokeWidth={1.5}/>
      <Line x1={x+6} y1={y-6} x2={x-6} y2={y+6} stroke={c} strokeWidth={1.5}/>
      {[0,45,90,135,180,225,270,315].map(a => <Circle key={a} cx={x+10*Math.cos(a*Math.PI/180)} cy={y+10*Math.sin(a*Math.PI/180)} r={1.8} fill={c}/>)}
    </G>,
    // Mitten
    (x,y,c,k) => <G key={k} transform={`translate(${x-9},${y-13})`}>
      <Path d="M3 26 Q0 18 0 11 L0 5 Q0 0 5 0 Q10 0 10 5 L10 9 L12 7 Q14 3 18 5 Q20 9 16 13 L10 19 L10 26 Z" stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={0} y1={18} x2={10} y2={18} stroke={c} strokeWidth={1.3}/>
    </G>,
    // Penguin
    (x,y,c,k) => <G key={k}>
      <Ellipse cx={x} cy={y+4} rx={8} ry={10} stroke={c} strokeWidth={1.5} fill="none"/>
      <Circle cx={x} cy={y-9} r={6} stroke={c} strokeWidth={1.5} fill="none"/>
      <Circle cx={x-1.8} cy={y-10} r={1.5} fill={c}/><Circle cx={x+1.8} cy={y-10} r={1.5} fill={c}/>
      <Line x1={x-8} y1={y+2} x2={x-14} y2={y+6} stroke={c} strokeWidth={1.5}/>
      <Line x1={x+8} y1={y+2} x2={x+14} y2={y+6} stroke={c} strokeWidth={1.5}/>
    </G>,
    // Bell
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x} ${y-14} Q${x-13} ${y-12} ${x-13} ${y+2} L${x+13} ${y+2} Q${x+13} ${y-12} ${x} ${y-14} Z`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x-15} y1={y+2} x2={x+15} y2={y+2} stroke={c} strokeWidth={2}/>
      <Circle cx={x} cy={y+6} r={2.5} fill={c}/>
      <Line x1={x} y1={y-14} x2={x} y2={y-20} stroke={c} strokeWidth={1.5}/>
    </G>,
    // Scarf
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x-14} ${y-3} Q${x-9} ${y-9} ${x} ${y-3} Q${x+9} ${y+3} ${x+14} ${y-3}`} stroke={c} strokeWidth={3} fill="none" strokeLinecap="round"/>
      <Line x1={x+14} y1={y-3} x2={x+14} y2={y+10} stroke={c} strokeWidth={3}/>
    </G>,
    // Snowdrop
    (x,y,c,k) => <G key={k}>
      <Line x1={x} y1={y-14} x2={x} y2={y+6} stroke={c} strokeWidth={1.5}/>
      <Ellipse cx={x} cy={y-5} rx={5} ry={8} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x-8} y1={y-2} x2={x-14} y2={y-6} stroke={c} strokeWidth={1.2}/>
      <Line x1={x+8} y1={y-2} x2={x+14} y2={y-6} stroke={c} strokeWidth={1.2}/>
    </G>,
    // Falling snow circle
    (x,y,c,k) => <G key={k}>
      {[[0,0],[8,-5],[-8,-4],[5,8],[-6,7],[10,4],[-11,3],[3,-10]].map(([dx,dy],i) => <Circle key={i} cx={x+dx} cy={y+dy} r={i===0?3:1.8} fill={c} opacity={0.7}/>)}
    </G>,
  ];
  return <Svg width={w} height={h}>{draw(pts, shapes, P)}</Svg>;
}

// ══════════════════════════════════════════════════════════════════════════════
// TECH
// ══════════════════════════════════════════════════════════════════════════════
function TechSvg({ w, h }: { w: number; h: number }) {
  const P = ["#40C4FF","#69F0AE","#E040FB","#FFD740","#FF80AB","#B388FF","#EEFF41","#80D8FF","#A0FFA0","#80FFFF"];
  const pts = useMemo(() => scatter(38, w, h, 37), [w, h]);
  const shapes: Shape[] = [
    (x,y,c,k) => <G key={k} transform={`translate(${x-11},${y-11})`}>
      <Rect x={3} y={3} width={16} height={16} rx={2} stroke={c} strokeWidth={1.5} fill="none"/>
      {[6,11,16].map(i => <Line key={i} x1={0} y1={i} x2={3} y2={i} stroke={c} strokeWidth={1.3}/>)}
      {[6,11,16].map(i => <Line key={`r${i}`} x1={19} y1={i} x2={22} y2={i} stroke={c} strokeWidth={1.3}/>)}
      {[6,11,16].map(i => <Line key={`t${i}`} x1={i} y1={0} x2={i} y2={3} stroke={c} strokeWidth={1.3}/>)}
      {[6,11,16].map(i => <Line key={`b${i}`} x1={i} y1={19} x2={i} y2={22} stroke={c} strokeWidth={1.3}/>)}
      <Rect x={7} y={7} width={8} height={8} rx={1} stroke={c} strokeWidth={1} fill="none"/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Rect x={x-6} y={y-13} width={12} height={22} rx={3} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x-3} y1={y-10} x2={x+3} y2={y-10} stroke={c} strokeWidth={1.3}/>
      <Circle cx={x} cy={y+5} r={2.5} stroke={c} strokeWidth={1.3} fill="none"/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x-15} ${y-7} Q${x} ${y-20} ${x+15} ${y-7}`} stroke={c} strokeWidth={2} fill="none" strokeLinecap="round"/>
      <Path d={`M${x-9} ${y-1} Q${x} ${y-10} ${x+9} ${y-1}`} stroke={c} strokeWidth={2} fill="none" strokeLinecap="round"/>
      <Path d={`M${x-4} ${y+5} Q${x} ${y-1} ${x+4} ${y+5}`} stroke={c} strokeWidth={2} fill="none" strokeLinecap="round"/>
      <Circle cx={x} cy={y+9} r={2.5} fill={c}/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Rect x={x-13} y={y-6} width={24} height={12} rx={3} stroke={c} strokeWidth={1.5} fill="none"/>
      <Rect x={x+11} y={y-3} width={4} height={6} rx={2} stroke={c} strokeWidth={1.3} fill="none"/>
      <Rect x={x-11} y={y-4} width={14} height={8} rx={2} fill={c} opacity={0.6}/>
    </G>,
    (x,y,c,k) => <Path key={k}
      d={`M${x-7} ${y-13} L${x-7} ${y+13} L${x-1} ${y+6} L${x+5} ${y+16} L${x+8} ${y+14} L${x+2} ${y+4} L${x+11} ${y+4} Z`}
      stroke={c} strokeWidth={1.5} fill="none"
    />,
    (x,y,c,k) => <G key={k} transform={`translate(${x-14},${y-9})`}>
      <Rect x={3} y={0} width={22} height={14} rx={2} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={0} y1={16} x2={28} y2={16} stroke={c} strokeWidth={2}/>
      <Rect x={11} y={14} width={6} height={2} rx={1} fill={c} opacity={0.7}/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Circle cx={x-8} cy={y} r={6} stroke={c} strokeWidth={1.3} fill="none"/>
      <Circle cx={x+4} cy={y-4} r={8} stroke={c} strokeWidth={1.3} fill="none"/>
      <Circle cx={x+11} cy={y+2} r={5} stroke={c} strokeWidth={1.3} fill="none"/>
      <Line x1={x-14} y1={y+6} x2={x+17} y2={y+6} stroke={c} strokeWidth={1.5}/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Circle cx={x} cy={y-5} r={9} stroke={c} strokeWidth={1.5} fill="none"/>
      <Rect x={x-4} y={y+4} width={8} height={7} rx={2} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x-3} y1={y+11} x2={x+3} y2={y+11} stroke={c} strokeWidth={1.3}/>
      <Line x1={x-2} y1={y+13} x2={x+2} y2={y+13} stroke={c} strokeWidth={1.3}/>
      <Line x1={x} y1={y-13} x2={x} y2={y-20} stroke={c} strokeWidth={1.3}/>
      <Line x1={x-7} y1={y-17} x2={x-11} y2={y-21} stroke={c} strokeWidth={1.3}/>
      <Line x1={x+7} y1={y-17} x2={x+11} y2={y-21} stroke={c} strokeWidth={1.3}/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Rect x={x-10} y={y-10} width={20} height={20} rx={3} stroke={c} strokeWidth={1.5} fill="none"/>
      <Rect x={x-6} y={y-6} width={12} height={12} rx={1} stroke={c} strokeWidth={1} fill="none"/>
      <Circle cx={x} cy={y} r={3} stroke={c} strokeWidth={1} fill="none"/>
    </G>,
    (x,y,c,k) => <SvgText key={k} x={x-12} y={y+5} fill={c} fontSize={11} fontFamily="monospace">{"</>  "}</SvgText>,
  ];
  return <Svg width={w} height={h}>{draw(pts, shapes, P)}</Svg>;
}

// ══════════════════════════════════════════════════════════════════════════════
// FASHION
// ══════════════════════════════════════════════════════════════════════════════
function FashionSvg({ w, h }: { w: number; h: number }) {
  const P = ["#FF80AB","#E040FB","#FFD740","#B388FF","#FF4B8B","#40C4FF","#EEFF41","#FF6E40","#FF80FF","#FFB0D0"];
  const pts = useMemo(() => scatter(38, w, h, 41), [w, h]);
  const shapes: Shape[] = [
    (x,y,c,k) => <Path key={k}
      d={`M${x} ${y+9} C${x-17} ${y-4} ${x-11} ${y-15} ${x} ${y-5} C${x+11} ${y-15} ${x+17} ${y-4} ${x} ${y+9} Z`}
      stroke={c} strokeWidth={1.5} fill="none"
    />,
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x} ${y} Q${x-15} ${y-11} ${x-17} ${y} Q${x-15} ${y+11} ${x} ${y}`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Path d={`M${x} ${y} Q${x+15} ${y-11} ${x+17} ${y} Q${x+15} ${y+11} ${x} ${y}`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Circle cx={x} cy={y} r={2.5} fill={c}/>
    </G>,
    (x,y,c,k) => <G key={k} transform={`translate(${x-4},${y-14})`}>
      <Rect x={0} y={8} width={8} height={18} rx={2} stroke={c} strokeWidth={1.5} fill="none"/>
      <Path d="M0 8 L0 3 Q4 0 8 3 L8 8" stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={0} y1={14} x2={8} y2={14} stroke={c} strokeWidth={1}/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Circle cx={x} cy={y+7} r={7} stroke={c} strokeWidth={1.5} fill="none"/>
      <Path d={`M${x-7} ${y-5} L${x-5} ${y-13} L${x} ${y-17} L${x+5} ${y-13} L${x+7} ${y-5} L${x} ${y-3} Z`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x-7} y1={y-5} x2={x+7} y2={y-5} stroke={c} strokeWidth={1}/>
    </G>,
    (x,y,c,k) => <G key={k} transform={`translate(${x-11},${y-11})`}>
      <Rect x={0} y={7} width={22} height={16} rx={4} stroke={c} strokeWidth={1.5} fill="none"/>
      <Path d="M4 7 Q4 0 11 0 Q18 0 18 7" stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={0} y1={13} x2={22} y2={13} stroke={c} strokeWidth={1}/>
      <Rect x={8} y={15} width={5} height={3} rx={1} stroke={c} strokeWidth={1} fill="none"/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x-13} ${y+7} L${x-13} ${y-5} L${x-5} ${y+2} L${x} ${y-9} L${x+5} ${y+2} L${x+13} ${y-5} L${x+13} ${y+7} Z`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x-13} y1={y+7} x2={x+13} y2={y+7} stroke={c} strokeWidth={1.5}/>
      <Circle cx={x} cy={y-9} r={1.8} fill={c}/><Circle cx={x-13} cy={y-5} r={1.8} fill={c}/><Circle cx={x+13} cy={y-5} r={1.8} fill={c}/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x-13} ${y-8} Q${x-15} ${y-18} ${x} ${y-18} Q${x+15} ${y-18} ${x+13} ${y-8} L${x+16} ${y+8} L${x-16} ${y+8} Z`} stroke={c} strokeWidth={1.5} fill="none"/>
      <Line x1={x-16} y1={y+4} x2={x+16} y2={y+4} stroke={c} strokeWidth={1}/>
      <Line x1={x-8} y1={y-8} x2={x+8} y2={y-8} stroke={c} strokeWidth={1}/>
    </G>,
    (x,y,c,k) => <G key={k}>
      <Path d={`M${x} ${y-13} Q${x+3} ${y-3} ${x+13} ${y} Q${x+3} ${y+3} ${x} ${y+13} Q${x-3} ${y+3} ${x-13} ${y} Q${x-3} ${y-3} ${x} ${y-13} Z`} stroke={c} strokeWidth={1.5} fill="none"/>
    </G>,
    (x,y,c,k) => <G key={k}>
      {[0,45,90,135,180,225,270,315].map(a => <Line key={a} x1={x} y1={y} x2={x+11*Math.cos(a*Math.PI/180)} y2={y+11*Math.sin(a*Math.PI/180)} stroke={c} strokeWidth={a%90===0?2:1.3}/>)}
      <Circle cx={x} cy={y} r={2.5} fill={c}/>
    </G>,
    (x,y,c,k) => <G key={k} transform={`translate(${x-12},${y-9})`}>
      <Path d="M0 14 Q0 7 5 5 L14 3 Q20 1 22 7 L26 14 Z" stroke={c} strokeWidth={1.5} fill="none"/>
      <Path d="M2 14 Q-2 8 -2 2 L2 -2" stroke={c} strokeWidth={1.5} fill="none"/>
    </G>,
  ];
  return <Svg width={w} height={h}>{draw(pts, shapes, P)}</Svg>;
}

// ─── Config ───────────────────────────────────────────────────────────────────
export const PATTERN_CONFIGS: Record<PatternKey, { bg: string }> = {
  animals:  { bg: "#0E0E16" },
  space:    { bg: "#0A0A18" },
  science:  { bg: "#090F09" },
  gaming:   { bg: "#09091C" },
  flowers:  { bg: "#100912" },
  fantasy:  { bg: "#100816" },
  sea:      { bg: "#08101C" },
  food:     { bg: "#120A00" },
  music:    { bg: "#130808" },
  winter:   { bg: "#080C18" },
  tech:     { bg: "#060C06" },
  fashion:  { bg: "#120810" },
};

// ─── Main export ──────────────────────────────────────────────────────────────
interface Props { patternKey: PatternKey; width: number; height: number; style?: any; }

export const PatternBackground = memo(function PatternBackground({ patternKey, width: w, height: h, style }: Props) {
  const cfg = PATTERN_CONFIGS[patternKey] ?? PATTERN_CONFIGS.animals;
  const renderSvg = () => {
    switch (patternKey) {
      case "animals":  return <AnimalsSvg w={w} h={h}/>;
      case "space":    return <SpaceSvg w={w} h={h}/>;
      case "science":  return <ScienceSvg w={w} h={h}/>;
      case "gaming":   return <GamingSvg w={w} h={h}/>;
      case "flowers":  return <FlowersSvg w={w} h={h}/>;
      case "fantasy":  return <FantasySvg w={w} h={h}/>;
      case "sea":      return <SeaSvg w={w} h={h}/>;
      case "food":     return <FoodSvg w={w} h={h}/>;
      case "music":    return <MusicSvg w={w} h={h}/>;
      case "winter":   return <WinterSvg w={w} h={h}/>;
      case "tech":     return <TechSvg w={w} h={h}/>;
      case "fashion":  return <FashionSvg w={w} h={h}/>;
    }
  };
  return (
    <View style={[{ backgroundColor: cfg.bg, overflow: "hidden" }, style]}>
      {renderSvg()}
    </View>
  );
});
