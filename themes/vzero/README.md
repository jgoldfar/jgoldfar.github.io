# JGv0 theme for Hugo

A personal-site theme derived from [Universal](https://github.com/devcows/hugo-universal-theme)
(Bootstrapious template, Hugo port by DevCows), vendored into this site and
rewritten in December 2026: it has no Bootstrap, jQuery, JavaScript, or
third-party requests, and all assets are self-hosted.

Configuration is documented where it is used:

- `hugo.toml` in the site root: every parameter the theme reads, with comments.
- The comment at the top of each template in `layouts/`: what it renders and
  which params, data files, and front matter it reads.
- `assets/css/main.css`: design tokens (colours meeting WCAG AA contrast)
  and the stylesheet layout. Site overrides go in the site's
  `assets/css/custom.css`.
- `assets/icons/LICENSE.txt`: how to add an icon.

Layout map:

| Page | Template |
|---|---|
| Home | `layouts/home.html` (sections in `layouts/_partials/home/`) |
| Regular pages | `layouts/page.html` |
| `layout: contact` pages | `layouts/contact.html` |
| Section lists | `layouts/section.html` |
| Not found | `layouts/404.html` |

All of them fill the `main` block of `layouts/baseof.html`.

Licences: see `LICENSE` (MIT, plus the bundled font and icon licences).
