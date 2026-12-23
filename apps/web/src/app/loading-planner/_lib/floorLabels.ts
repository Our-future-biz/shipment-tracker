// Where the number of each piece stands on the screen's floor plan, and how large. Pure, in the
// drawing's own millimetres: x runs along the container, y across it.

export interface LabelPiece {
  x: number;
  y: number;
  length: number;
  width: number;
  text: string;
}

export interface FloorLabel {
  x: number;
  y: number;
  size: number;
  /** Larger than its piece: it reaches over its neighbours and needs an outline to be read. */
  over: boolean;
}

/** A mark drawn over the pieces (the middle of the floor, the centre of gravity): half as wide and high as `r`. */
export interface LabelMark {
  x: number;
  y: number;
  r: number;
}

interface Box {
  x: number;
  y: number;
  halfW: number;
  halfH: number;
}

/** The least height a number is read at, in px on the screen. */
const LEAST_PX = 9;

/** `least` for a drawing of `drawn` mm shown in a box `box` px wide and at most `highest` px high: the drawing is as large as the box takes whole. */
export const leastLabelMm = (drawn: { width: number; height: number }, box: number, highest: number): number => LEAST_PX * Math.max(drawn.width / Math.max(box, 1), drawn.height / highest);

// A number that does not find room at the least size is tried at these shares of it.
const SMALLER = [1, 0.85, 0.7];

// The width of one letter of the bold face, as a share of its size.
const LETTER = 0.62;
const overlap = (a: Box, b: Box) => Math.abs(a.x - b.x) < a.halfW + b.halfW && Math.abs(a.y - b.y) < a.halfH + b.halfH;

// Where on its piece a number may stand, the middle first.
const PLACES = [0, -1 / 4, 1 / 4, -3 / 8, 3 / 8].flatMap((along) => [0, -1 / 4, 1 / 4].map((across) => ({ along, across })));
PLACES.sort((a, b) => Math.hypot(a.along, a.across) - Math.hypot(b.along, b.across));

/**
 * The numbers of the pieces on a floor. Each is as large as its piece allows and moves off a mark
 * that would cover it. One too small to read (a pipe, a beam on its edge) is drawn `least` high over
 * its piece, where no other number and no mark is in its way; where there is no room for that, a
 * little smaller; else it stays as its piece allows.
 */
export function floorLabels(pieces: readonly LabelPiece[], floorWidth: number, least: number, marks: readonly LabelMark[]): FloorLabel[] {
  const blocked: Box[] = marks.map((m) => ({ x: m.x, y: m.y, halfW: m.r, halfH: m.r }));
  const fitting = (p: LabelPiece) => Math.min(p.width * 0.45, p.length / (p.text.length * 0.75), floorWidth * 0.16);
  const boxAt = (p: LabelPiece, size: number, place: { along: number; across: number }): Box => ({
    x: p.x + p.length * (0.5 + place.along),
    y: p.y + p.width * (0.5 + place.across),
    halfW: (p.text.length * LETTER * size) / 2,
    halfH: size / 2,
  });
  const inside = (p: LabelPiece, b: Box) => b.x - b.halfW >= p.x && b.x + b.halfW <= p.x + p.length && b.y - b.halfH >= p.y && b.y + b.halfH <= p.y + p.width;

  const labels = pieces.map((p) => {
    const size = fitting(p);
    const boxes = PLACES.map((place) => boxAt(p, size, place));
    const box = boxes.find((b) => inside(p, b) && !blocked.some((mark) => overlap(b, mark))) ?? boxes[0]!;
    return { box, label: { x: box.x, y: box.y, size, over: false } };
  });
  // The enlarged ones after the others, so that none covers a number that is readable where it stands.
  // Nor one that is nearly so, which may find no room to grow.
  const readable = labels.map((l) => (l.label.size >= least * SMALLER[SMALLER.length - 1]! ? l.box : null));
  const enlarged: Box[] = [];
  return labels.map(({ label }, index) => {
    if (label.size >= least) return label;
    const taken = [...blocked, ...readable.filter((box, other) => box !== null && other !== index), ...enlarged] as Box[];
    for (const size of SMALLER.map((share) => share * least).filter((s) => s > label.size)) {
      const box = PLACES.map((place) => boxAt(pieces[index]!, size, place)).find((b) => !taken.some((t) => overlap(b, t)));
      if (!box) continue;
      enlarged.push(box);
      readable[index] = null;
      return { x: box.x, y: box.y, size, over: true };
    }
    return label;
  });
}
