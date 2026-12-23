import { Alert } from "antd";

interface ReadingNotesProps {
  notes: string[];
}

// What the reading left out or could not read, so nobody takes the review for the whole document.
export function ReadingNotes({ notes }: ReadingNotesProps) {
  if (notes.length === 0) return null;
  return (
    <Alert
      className="mb-3 text-left"
      type="warning"
      showIcon
      message={notes.map((note) => (
        <div key={note}>{note}</div>
      ))}
    />
  );
}
