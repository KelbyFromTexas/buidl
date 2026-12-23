// The BUIDL mark, three cubes, which is also how the Genie shows what it is doing.

export type CubeState = 'idle' | 'listening' | 'work' | 'planning' | 'testing' | 'happy' | 'sad' | 'sleep';

// [class, x, y, left face, right face] of each cube; the top face is always white.
const CUBES = [
  ['a', 50, 29, '#fff0a3', '#ffc43d'],
  ['b', 30.5, 62.5, '#35f3da', '#12bfaf'],
  ['c', 69.5, 62.5, '#ffd91f', '#f2a516'],
] as const;
const R = 19;
const W = 16.5; // half the width of a cube seen corner-on

export function Cubes({ size = 32, state = 'idle', label }: { size?: number; state?: CubeState; label?: string }) {
  return (
    <svg className={`cubes ${state}`} width={size} height={size} viewBox="0 0 100 100" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {CUBES.map(([name, x, y, left, right]) => (
        <g key={name} className={`cube ${name}`}>
          <path d={`M${x} ${y - R}l${W} ${R / 2}l${-W} ${R / 2}l${-W} ${-R / 2}z`} fill="#fbfdff" />
          <path d={`M${x - W} ${y - R / 2}l${W} ${R / 2}v${R}l${-W} ${-R / 2}z`} fill={left} />
          <path d={`M${x + W} ${y - R / 2}l${-W} ${R / 2}v${R}l${W} ${-R / 2}z`} fill={right} />
        </g>
      ))}
    </svg>
  );
}
