import { Alert } from "antd";

interface ReadingNotesProps {
  notes: string[];
  tone?: "warning" | "info";
}

// What the reading left out or could not read, so nobody takes the review for the whole document.
export function ReadingNotes({ notes, tone = "warning" }: ReadingNotesProps) {
  if (notes.length === 0) return null;
  return (
    <Alert
      className="mb-3 text-left"
      type={tone}
      showIcon
      message={notes.map((note) => (
        <div key={note}>{note}</div>
      ))}
    />
  );
}
