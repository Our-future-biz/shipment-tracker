// The largest picture the AI reads, as the server checks it (apps/api/lib/aiPicture.ts): a larger one is
// refused here, before it is sent, with the server's own sentence.
export const MAX_AI_PICTURE_MB = 7;
export const MAX_AI_PICTURE_BYTES = MAX_AI_PICTURE_MB * 1024 * 1024;
export const AI_PICTURE_TOO_LARGE = `The picture is larger than ${MAX_AI_PICTURE_MB} MB, the most the AI takes - save it smaller (a lower resolution or a JPG), or as a PDF`;

// By the name's ending, as the server tells a picture (extraction detectMediaType, the holiday reader).
const PICTURE = /\.(png|jpe?g|gif|webp)$/i;

/** Whether a file is a picture, by its name, larger than the AI reads. */
export const tooLargeForAi = (file: { name: string; size: number }): boolean => PICTURE.test(file.name) && file.size > MAX_AI_PICTURE_BYTES;
