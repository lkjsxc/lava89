# Language table

`table.js` is made from [eld](https://github.com/nitotm/efficient-language-detector-js) 2.1.1 by Nito T.M.,
available under Apache-2.0 (see `LICENSE`).

Changes: only the "extrasmall" data set, only the 40 languages below, and only the n-grams among the 500 highest-scoring
of at least one of them, each with its score in every one of the 40 that has it. They are written as one line each: a
letter for the language ("a" is the first, "A" the 27th) and the score. `web/src/shared/note-language.ts` reads the
table the way eld's `languageDetector.js` does, and is stricter about when it answers.

Languages: English, Spanish, Portuguese, French, German, Italian, Dutch, Swedish, Norwegian, Danish, Finnish, Polish,
Czech, Turkish, Romanian, Vietnamese, Malay (Indonesian is told as Malay), Russian, Ukrainian, Arabic, Persian,
Hungarian and Estonian. Then those that would otherwise be taken for one of these: Slovak, Slovenian, Filipino,
Croatian, Lithuanian, Latvian, Catalan, Albanian, Basque, Icelandic, Azerbaijani, Belarusian, Bulgarian, Serbian,
Kurdish, Urdu and Yoruba. Languages with a script of their own are told by their letters and need no table.
