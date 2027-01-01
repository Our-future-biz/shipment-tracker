import { TimePicker } from "antd";
import dayjs from "dayjs";
import { SailingDayInput } from "./SailingDayInput";

interface CutoffInputProps {
  /** What is read out: "Cut-off", "Documents cut-off". */
  label: string;
  day: string | null | undefined;
  /** "HH:MM"; "" for the whole day. */
  time: string;
  /** `part`: the day is typed in part, so its hour stays for the day to come. */
  onDay: (day: string, part: boolean) => void;
  onTime: (time: string) => void;
  half: boolean;
  onHalf: (half: boolean) => void;
}

/** A cut-off of a sailing: its day and, where there is one, its hour. Without a day there is no hour to give. */
export function CutoffInput({ label, day, time, onDay, onTime, half, onHalf }: CutoffInputProps) {
  return (
    <span className="flex gap-2">
      <span className="min-w-0 flex-1">
        <SailingDayInput label={`${label} date`} value={day} onChange={onDay} half={half} onHalf={onHalf} />
      </span>
      <TimePicker
        aria-label={`${label} hour`}
        className="w-[104px] shrink-0"
        format="HH:mm"
        minuteStep={5}
        needConfirm={false}
        placeholder="Hour"
        disabled={!day}
        value={day && time ? dayjs(`2000-01-01T${time}`) : null}
        onChange={(at) => onTime(at ? at.format("HH:mm") : "")}
      />
    </span>
  );
}
