/**
 * Entry point for the theme's optional enhancements, bundled by Hugo's
 * built-in esbuild (js.Build in layouts/_partials/enhance.html). The site is
 * complete without this file: every feature here adds polish to markup
 * that already works, and must leave the page unchanged when its browser
 * support or the element it decorates is missing.
 *
 * Loaded as a module script, so browsers without ES modules skip it, and it
 * runs after the document is parsed.
 *
 * Hugo strips the types without checking them; `make typecheck` checks them
 * (tsconfig.json in the site root).
 */
import { initSpotlight } from "./spotlight";

initSpotlight();
