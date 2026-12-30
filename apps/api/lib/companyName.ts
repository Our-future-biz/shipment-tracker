// Company names as two of them are compared: without case, accents, punctuation and the legal form. Pure.

// Legal forms left out when a typed name is compared with the company's ("Maersk" names "Maersk A/S").
const LEGAL_FORMS = new Set([
  "sro", "spol", "as", "vos", "ks", "zs", "se", "gmbh", "ag", "kg", "co", "ohg", "ug", "mbh",
  "ltd", "limited", "llc", "llp", "inc", "corp", "plc", "bv", "nv", "sa", "sas", "sarl", "srl",
  "spa", "sp", "zoo", "kft", "oy", "ab", "aps", "doo", "sl", "lda", "bvba",
  // the parts of a form typed with spaces: "spol. s r. o.", "a. s.", "sp. z o.o."
  "a", "s", "r", "o", "ro", "z", "oo",
]);

/** A company name in two: the words typed names are matched by, and the words of its legal form, both without case, accents or punctuation. */
function nameParts(name: string): { words: string[]; form: string[] } {
  const words = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    // "s.r.o." and "A/S" are one word each once their dots and slashes go.
    .replace(/(\b\w)[./](?=\w\b)/g, "$1")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  const form: string[] = [];
  while (words.length > 1 && LEGAL_FORMS.has(words[words.length - 1]!)) form.unshift(words.pop()!);
  return { words, form };
}

/** A company name as typed names are matched to it: no case, accents, punctuation or legal form. */
export const nameKey = (name: string): string => nameParts(name).words.join(" ");

/** The legal form a name is written with ("sro", "as"; "" for none), however it is spelt: "spol. s r.o." is "sro". */
export const legalFormOf = (name: string): string =>
  nameParts(name)
    .form.filter((w) => w !== "spol" && w !== "co")
    .join("")
    .replace("limited", "ltd");

/** Whether two printed names are one company: the same name, or one that goes on where the other stops ("ACME" and "ACME Praha"). */
export function sameCompanyName(a: string, b: string): boolean {
  const [x, y] = [a, b].map((name) => `${nameKey(name.split(/\r?\n/).find((l) => l.trim()) ?? "")} `).sort((p, q) => p.length - q.length) as [string, string];
  return x.trim() !== "" && y.startsWith(x);
}
