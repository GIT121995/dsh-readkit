# Vendored browser libraries for the demo page

These files are served locally by the demo recorder (`demo/harness/host.mjs`) so
the recorded page needs no network access. They are used by `demo/page` only;
the readkit plugin itself does not import them.

| File | Source | License |
| --- | --- | --- |
| `react.development.js` | React 18 development build (`react` npm package) | MIT (license header retained in the file) |
| `react-dom.development.js` | React DOM 18 development build (`react-dom` npm package) | MIT (license header retained in the file) |
| `gifenc.esm.js` | [gifenc](https://github.com/mattdesl/gifenc) 1.0.3, `dist/gifenc.esm.js` | MIT, see `gifenc.LICENSE.md` |

`gifenc.esm.js` has the original trailing `//# sourceMappingURL=` comment.
The `.map` file is intentionally not vendored.
