/** ISO 639-1 codes, in the order of the letters in `ngrams`. */
export const languages: readonly string[];
/** One character for each of the 256 byte values. */
export const dictionary: string;
/** A line each: the n-gram, a tab, then for each language a letter ("a" is the first, "A" the 27th) and its score. */
export const ngrams: string;
