/**
 * A sentence ending in one full stop: the server's message often ends with its own, so
 * `${message}.` showed "..". Adds the stop only when the text does not end a sentence already.
 */
export const sentence = (text: string) => {
  const t = text.trimEnd();
  return /[.!?…]$/.test(t) ? t : `${t}.`;
};
