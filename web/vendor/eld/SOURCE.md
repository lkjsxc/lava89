# Language table

`table.js` is made from [eld](https://github.com/nitotm/efficient-language-detector-js) 2.1.1 by Nito T.M.,
available under Apache-2.0 (see `LICENSE`).

Changes: only the "extrasmall" data set, only the 23 languages below, and for each language only its 500
highest-scoring n-grams (10,367 in all), written as one line each. `web/src/shared/note-language.ts` reads the table
the way eld's `languageDetector.js` does.

Languages: English, Spanish, Portuguese, French, German, Italian, Dutch, Swedish, Norwegian, Danish, Finnish, Polish,
Czech, Turkish, Romanian, Vietnamese, Malay (Indonesian is told as Malay), Russian, Ukrainian, Arabic, Persian,
Hungarian and Estonian. Languages with a script of their own are told by their letters and need no table.
