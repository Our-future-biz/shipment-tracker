// The largest picture the AI is sent. The Claude API takes a picture of at most 10 MB written as
// base64, which is a third longer than the file: 7.5 MB of file. 7 MiB is 9.8 MB as base64, under
// the limit however a megabyte is counted. A picture is sent as it was uploaded, never made smaller,
// so its own size is what counts.
export const MAX_AI_PICTURE_MB = 7;
export const MAX_AI_PICTURE_BYTES = MAX_AI_PICTURE_MB * 1024 * 1024;

const TOO_LARGE = `picture is larger than ${MAX_AI_PICTURE_MB} MB, the most the AI takes - save it smaller (a lower resolution or a JPG), or as a PDF`;
/** The sentence for a larger picture; the screens that upload one say the same before sending it. */
export const AI_PICTURE_TOO_LARGE = `The ${TOO_LARGE}`;
/** The same after a file's name, as a pre-alert names a file it leaves out ("photo.png was not read: the picture is ..."). */
export const AI_PICTURE_TOO_LARGE_REASON = `the ${TOO_LARGE}`;

/** Whether a picture, as base64, is larger than the AI takes: its own bytes, the "=" at the end no part of them. */
export const isTooLargeForAi = (fileBase64: string): boolean => Buffer.byteLength(fileBase64, "base64") > MAX_AI_PICTURE_BYTES;
