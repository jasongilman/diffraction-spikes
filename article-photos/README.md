# Article photos

The originals of the Article tab's photos are in `originals/`. The page doesn't use them directly:
`scripts/article-photos.py` (needs Pillow: `pip install Pillow`) sizes and crops each one and writes
a WebP to `src/article/photos/`, which the page bundles. To change a photo, replace its original
here (same name), or edit its crop in the script's `PHOTOS` table, and run the script again.
Each `<img data-photo="…">` in `index.html` names its WebP; one that is missing shows a placeholder.

| Original | In the article | Credit | Source |
| --- | --- | --- | --- |
| `carina-nebula.png` | Roman's image of the Carina Nebula, full width | NASA | [NASA's Roman Sees Stellar Melting Pot in Carina Nebula Complex](https://science.nasa.gov/missions/roman-space-telescope/nasas-roman-sees-stellar-melting-pot-in-carina-nebula-complex/) |
| `roman-star.png` | A bright star from that image, square crop, beside the f/1.8 photo | NASA | as above |
| `iphone-sun-f1.8.jpeg` | The sun over San Francisco, iPhone 18 Pro at f/1.8 (Monday 7 December 2026), square crop around the sun | Jason Gilman | |
| `iphone-sun-f4.jpg` | The sun through a dusty window, iPhone 18 Pro at f/4, square crop around the sun | Jason Gilman | |
| `roman-support-tubes.png` | Roman's telescope assembly; the page draws the arrows to the tubes over it | NASA/Chris Gunn | [Telescope for NASA's Roman Mission Complete, Delivered to Goddard](https://www.nasa.gov/missions/roman-space-telescope/telescope-for-nasas-roman-mission-complete-delivered-to-goddard) |
| `iphone-aperture-blade.jpg` | One iPhone 18 Pro aperture blade next to a 2 mm screw | iFixit, CC BY-NC-SA 3.0 | [Inside the Tiny Unfixable Eye](https://www.ifixit.com/News/119329/inside-the-tiny-unfixable-eye-iphone-18-pro-and-pro-max-teardown) |
