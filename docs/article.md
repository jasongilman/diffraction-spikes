# How the iPhone 18 Pro camera is similar to the Roman Space Telescope

AGU was last week, and on Monday NASA showed off the first images from the Nancy Grace Roman Space Telescope. NASA Administrator Jared Isaacman, Julie McEnery, and other members of the Roman team walked through them, and they are beautiful. I was especially excited because I had a small part in helping plan the cloud-based data processing and the data transfers through ground stations. It’s amazing to see something come to fruition after many years of work.

> **[Figure: photo]** Roman’s image of the Carina Nebula. Credit: NASA.

Looking at the images, I noticed that the bright stars had 12 spikes in a pattern that looked a lot like a picture my iPhone 18 Pro took of the sun that same morning.

> **[Figure: two photos side by side]** Left: a bright star in Roman’s image of the Carina Nebula (NASA). Right: the sun through my iPhone 18 Pro. Each has 12 spikes. Where do they come from?

I wanted to know why they looked so similar. Why were there 12 spikes, and what caused them? Did an iPhone and a giant NASA telescope have something in common in their image sensors or optics? Astronomers already know the answer, but I thought the reasons were worth sharing. Along the way I built some interactive physics simulations of different camera and space telescope hardware to make it easier to understand.

A big caveat: I’m not an astronomer or an optical engineer. If I’ve gotten something wrong, or you can explain part of it more clearly, I’d love to hear from you.

## Diffraction spikes

The spikes are called diffraction spikes, and they come from the telescope’s physical hardware, not from the star itself or the image sensor.

Telescopes like Roman are reflecting telescopes, which collect light with mirrors instead of lenses. They have a large curved primary mirror, a smaller secondary mirror, and an image sensor. Starlight bounces off the primary up to the secondary, which sends it back down through a hole in the primary to the sensor. The secondary mirror is held in place by struts, which on Roman are six support tubes. Those struts cause the spikes.

> **[Figure: photo with arrows labelled “support tubes”]** These tubes make the spikes. Credit: NASA/Chris Gunn. (You can take NASA’s 3D model of Roman apart on the Roman model tab.)

> *Pull quote:* If the tubes block light, how are they creating lines of light?

A strut blocks a thin strip of a star’s light on its way into the telescope. The blocked light is simply gone, but the light passing on either side of the gap spreads out at right angles to the strut. The thinner the strut, the farther the light spreads, and the longer the strut, the thinner the streak. So every star gets a streak through it, perpendicular to the strut and pointing both ways. The streak is always there, but it’s only bright enough to see around bright stars.

> **[Interactive: one strut]** One strut, followed from the star to the image. Step through it; from step 3, rotate the whole system and change the strut’s width. More controls on the One strut tab.

## Why does blocking light cause diffraction?

Space is filled with an electromagnetic field. Shake an electric charge and the field ripples outward, the way a pond ripples when you drop a stone in. Those ripples are light, and they travel at the speed of light.

Those waves carry energy. Put a bar in the way, in water or in light, and it leaves a shadow behind it. On an open stretch of wave, each part is flanked by neighbors moving the same way, so the wave keeps going straight. At the edge of the shadow, the wave has nothing beside it on one side, so some of it spreads sideways into the shadow while the rest keeps going forward. This bending around an obstacle is called diffraction.

You can see how different objects affect a wave in the wave pool simulation below. Add objects, drag them around, resize them, and watch the effect on a screen you can reposition.

> **[Interactive: wave pool]** The wave pool, opening on a strut: one of Roman’s round tubes seen end-on, so a circle. Waves come in from the left; drag the dashed screen to move it. Also on the Diffraction tab.

## Why does Roman have 12 spikes?

Roman has six struts holding its secondary mirror. Each strut causes two spikes, on opposite sides of the star’s center, so six struts make 12.

If the struts had been exactly opposite each other, their spikes would overlap and you would see six. Hubble is built that way. It has four struts in a cross, and opposite struts line up, so their spikes overlap and you see only four.

> **[Interactive: Each strut adds two spikes]** Add Roman’s or Hubble’s struts one at a time, and drag a strut’s handle to turn it.

The primary mirror also causes diffraction at its edges. When the edge is curved, like on Roman and Hubble, it spreads the light out evenly in every direction, which makes faint rings around the star instead of spikes. The rings are easiest to see in a single wavelength. Real images usually mix many wavelengths, and because each wavelength makes rings of a different size, they blur together.

Straight edges, like those on a hexagonal or square mirror, make the pattern much more noticeable. JWST’s diffraction pattern is wild. Its primary mirror is made of 18 hexagonal segments with small gaps between them, and in a single wavelength you can see a fascinating pattern of light and dark.

> **[Interactive: mirror shapes]** The star each mirror shape makes, with nothing in front of the mirror. Start with the circle, then try the straight edges, in one wavelength and in many.

## Why did my iPhone 18 Pro photo have 12 spikes?

The iPhone gets to 12 a different way. The iPhone 18 Pro is the first iPhone with an adjustable aperture: a ring of six thin blades in the main camera that opens and closes, with settings from f/1.48 to f/4. Photographers have a rule for blades. An even number gives the same number of spikes, because the spikes from opposite blades line up, so six blades should make a six-pointed star. Reviewers who shot the iPhone 18 Pro at f/4 report exactly that.

> **[Figure: two photos side by side]** The sun through my iPhone 18 Pro. Left: at f/4 (through a dusty window), 6 spikes. Right: at f/1.8, 12.

My photo was taken at f/1.8, though, and it has 12. The answer was in iFixit’s teardown photos. The edge of each blade has a bend partway along, so it presents two straight segments instead of one. When the aperture is mostly open, both segments border the opening, which makes a 12-sided hole with six edge directions and 12 spikes. When the aperture closes further, only one segment of each blade still borders the opening, which leaves a hexagon and six spikes.

> **[Figure: blade photo and tracing]** One of the six blades, in iFixit’s photo (left) and traced from it (right), with its two straight segments marked. Credit: iFixit, [Inside the Tiny Unfixable Eye](https://www.ifixit.com/News/119329/inside-the-tiny-unfixable-eye-iphone-18-pro-and-pro-max-teardown), [CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/).

The strut rule also explains why the rays in my photo look soft and wide: the longer the edge, the thinner the streak. The straight segments exposed at f/1.8 are short, so they spread their light over a wider angle.

> **[Interactive: iris]** The iPhone 18 Pro’s iris, traced from iFixit’s teardown. Pick one of the Camera app’s apertures, or drag a blade’s handle toward the centre to close it. More on the Camera tab.

## Try the simulations

All of the simulations in this article are in one place at [jasongilman.github.io/diffraction-spikes](https://jasongilman.github.io/diffraction-spikes/), with a tab for each, so you can try other strut layouts and mirror shapes yourself. Roman starts its first year of science observations in January, and I’m looking forward to seeing what scientists find in the data. If you’ve seen other cameras or telescopes with unusual spike patterns, I’d like to hear about them.

## References

- [Diffraction spike](https://en.wikipedia.org/wiki/Diffraction_spike), [Diffraction](https://en.wikipedia.org/wiki/Diffraction), and [Babinet’s principle](https://en.wikipedia.org/wiki/Babinet%27s_principle) on Wikipedia
- [Roman’s first images](https://www.nasa.gov/romanfirstimages), NASA
- [NASA’s Roman Sees Stellar Melting Pot in Carina Nebula Complex](https://science.nasa.gov/missions/roman-space-telescope/nasas-roman-sees-stellar-melting-pot-in-carina-nebula-complex/), NASA
- [Telescope for NASA’s Roman Mission Complete, Delivered to Goddard](https://www.nasa.gov/missions/roman-space-telescope/telescope-for-nasas-roman-mission-complete-delivered-to-goddard), NASA, source of the support tube photos
- [End-to-end numerical modeling of the Roman Space Telescope coronagraph](https://arxiv.org/abs/2309.16012), which describes the six support tubes
- [Webb’s Diffraction Spikes](https://science.nasa.gov/asset/webb/webbs-diffraction-spikes), NASA
- [Inside the Tiny Unfixable Eye: iPhone 18 Pro and Pro Max Teardown](https://www.ifixit.com/News/119329/inside-the-tiny-unfixable-eye-iphone-18-pro-and-pro-max-teardown), iFixit, licensed [CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/)

*I used Claude, Anthropic’s AI assistant, to help build the visualizations and fact-check the article.*
