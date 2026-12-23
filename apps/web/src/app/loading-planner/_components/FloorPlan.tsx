import { balanceOf } from "../_lib/balance";
import { floorLabels } from "../_lib/floorLabels";
import { hasDoors } from "../_lib/loadStats";
import type { ContainerLoad } from "../_lib/plan";
import { placeLabel, placesOf, placeTitle } from "../_lib/stuffing";

interface FloorPlanProps {
  load: ContainerLoad;
  /** The Tailwind fill class of a cargo line. */
  fillOf: (lineId: string) => string;
  /** The number a cargo line carries in the cargo table. */
  numberOf: (lineId: string) => number;
}

// The floor of one container seen from above, to scale: the front wall on the left, the doors on
// the right. Every piece standing on the floor carries the number of its cargo line (colour only
// helps) and of what stands on it, bottom up, as the PDF has it (placeLabel): "3 ×2" for two of
// line 3, "1/2" for a piece of line 2 on one of line 1. Cargo overhanging a flat rack is drawn
// beyond the frame. The cross marks the middle of the floor, the dot the centre of gravity.
export function FloorPlan({ load, fillOf, numberOf }: FloorPlanProps) {
  const { container, pieces } = load;
  const onFloor = pieces.filter((piece) => piece.y === 0);
  const places = placesOf(load);
  const doors = hasDoors(container);

  // The drawing covers the floor and whatever hangs over it, with a margin (wider at the door end, for its label).
  const margin = container.internalL * 0.01;
  const minZ = Math.min(0, ...onFloor.map((p) => p.z)) - margin;
  const maxZ = Math.max(container.internalL, ...onFloor.map((p) => p.z + p.length)) + margin + (doors ? container.internalW * 0.12 : 0);
  const minX = Math.min(0, ...onFloor.map((p) => p.x)) - margin;
  const maxX = Math.max(container.internalW, ...onFloor.map((p) => p.x + p.width)) + margin;

  const balance = balanceOf(pieces, container);
  const mark = container.internalW * 0.06;
  const line = container.internalL * 0.0015;
  const drawn = onFloor.map((piece) => {
    const layers = places.get(`${piece.x}|${piece.z}`) ?? [];
    return { piece, text: placeLabel(layers, numberOf), title: placeTitle(layers, numberOf) };
  });
  // The least size of a number is about 7 px where the drawing is 600 px wide.
  const labels = floorLabels(
    drawn.map(({ piece, text }) => ({ x: piece.z, y: piece.x, length: piece.length, width: piece.width, text })),
    container.internalW,
    container.internalL * 0.012,
    [
      { x: container.internalL / 2, y: container.internalW / 2, r: mark },
      { x: balance.cogZ, y: balance.cogX, r: mark * 0.45 },
    ],
  );

  return (
    <svg
      viewBox={`${minZ} ${minX} ${maxZ - minZ} ${maxX - minX}`}
      className="block w-full h-auto max-h-[280px]"
      role="img"
      aria-label={`Floor plan of the ${container.name}: ${onFloor.length === 1 ? "1 place" : `${onFloor.length} places`} on the floor, ${pieces.length} colli in all${doors ? ", doors on the right" : ""}`}
    >
      <rect x={0} y={0} width={container.internalL} height={container.internalW} strokeWidth={line * 2} className="fill-slate-50 stroke-slate-500" />
      {doors && (
        <>
          {/* The door end: a heavy line and its name, read from below as on a drawing. */}
          <line x1={container.internalL} y1={0} x2={container.internalL} y2={container.internalW} strokeWidth={line * 8} className="stroke-indigo-600" />
          <text
            x={container.internalL + container.internalW * 0.07}
            y={container.internalW / 2}
            fontSize={container.internalW * 0.07}
            textAnchor="middle"
            dominantBaseline="central"
            transform={`rotate(-90 ${container.internalL + container.internalW * 0.07} ${container.internalW / 2})`}
            className="fill-indigo-700 font-bold"
          >
            DOORS
          </text>
        </>
      )}
      {drawn.map(({ piece, title }, index) => (
        <rect key={index} x={piece.z} y={piece.x} width={piece.length} height={piece.width} strokeWidth={line} className={`${fillOf(piece.lineId)} stroke-slate-700`}>
          <title>{title}</title>
        </rect>
      ))}
      {/* The numbers over all the pieces: one larger than its thin piece reaches over the pieces beside it, in a white outline. */}
      {labels.map((label, index) => (
        <text
          key={index}
          x={label.x}
          y={label.y}
          fontSize={label.size}
          strokeWidth={label.over ? label.size * 0.2 : 0}
          textAnchor="middle"
          dominantBaseline="central"
          className="fill-slate-900 stroke-white font-bold pointer-events-none [paint-order:stroke]"
        >
          {drawn[index]!.text}
        </text>
      ))}
      <path
        d={`M ${container.internalL / 2 - mark} ${container.internalW / 2} h ${mark * 2} M ${container.internalL / 2} ${container.internalW / 2 - mark} v ${mark * 2}`}
        strokeWidth={line * 2}
        className="stroke-slate-900"
      />
      <circle cx={balance.cogZ} cy={balance.cogX} r={mark * 0.45} strokeWidth={line * 2} className={`${balance.ok ? "fill-emerald-600" : "fill-red-600"} stroke-white`} />
    </svg>
  );
}
