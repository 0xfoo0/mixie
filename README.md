# What is this

Two somewhat related tools: 

- `paintmixer.html`: A color mixing practice that allows only 3+3 primaries plus white and black on purpose.
Made to help who enjoyed painting in digital, have some idea when they pick up a brush, 
but yet do not know how to mix the paints to get what they desire. 
This is not a scientific tool but a toy/helper to build intuition. Read more in Limitation and Notes sections. 

- `gamutfilter.html`: An image filter based on approximation of the [gamut masking method by James Gurney](https://www.youtube.com/watch?v=qfE4E5goEIc). 
Given an input image, three primary colors and the option to add black paint, the tool 
computes an reconstruction as close to the original as possible using only the 
colors reachable from those base colors.   
This tool is less sound in its calculations than `paintmixer.html` in order to 
not have mixbox and spectral.js as runtime dependencies, and it lacks 
fun heuristics that a real artist would apply (for example, in Gurney's video linked above
the cooler panel's sky is saturated, but optimizer solving the difference between 
the original and the reconstruction will not make this choice),
but should be good enough 
for its purpose, which is again for building intuition.

# Usage

Use github pages: [paintmixer](https://0xfoo0.github.io/mixie/paintmixer) and [gamutfilter](https://0xfoo0.github.io/mixie/gamutfilter), 
or clone the repo and open the html files in the browser. 

## paintmixer

The interface goes from left to right (on mobile or narrow windoes this becomes a two-screen layout), 
top to bottom.
You pick or randomly select a target color on the left, then try to guess the closest color combo 
with the sliders & request a computed reference answer on the right. Rinse and repeat.

![Screenshot showing the entire interface](assets/screenshot.png)

No status is saved. If you think you broke anything, just refresh and it will reset.

Originally inspired by [colorfle](https://colorfle.com/practice/) (random target color, fixed candidate color ratios, with complex swatches)
and other sites like it,
this tool's intended
usage is that the user picks colors & their shares, and then checkes the mixing result before
making another attempt or review the answer. 
To make it less overwhelming though, there is also a live preview mode, and a debug mode where 
the program simply computes the best combo whenever user picks a color.  

## gamutfilter

The interface goes from left to right, top to bottom. Should be self-explaining (demo image adapted from, again, [James Gurney's demo vid](https://www.youtube.com/watch?v=qfE4E5goEIc)):

![Screenshot showing the entire interface of gamutfilter](assets/gamut.png)

# Limitation of paintmixer, and notes on pigments and the choice of primary hex and scatter values

Many colors are not reachable using these primaries plus w/b. 
The program will try to present the closest possible combo as the answer.
However, the current scoring method may not be the most desirable or of practical help.
For example, a vibrant purple will be approximated by ultramarine plus white
but reporting a dull purple might be more useful.

And some nuance / important details (depending on where you come from) about the colors that bear names. 

First, their scatter values are calibrated against Mixbox and are not real data. 

Second, my amateur understanding is that neither pigment code nor name forms a 
stable link with a specific coloration, so the color names used as presets in this 
program is almost only a hint. 
For example, my Cotman Watercolors 12 tube set from Winsor & Newton includes 
a Alizarin Crimson Hue with pigment code PR179, but the same pigment code
was used for Perylene Maroon in W&N's [professional Watercolor line](https://www.winsornewton.com/products/professional-watercolour-perylene-maroon).
Alizarin Crimson is [commonly](https://www.colorhexa.com/e32636) mapped to `#E32636`, 
which [this paper on historical artist pigments and color index names](https://zenodo.org/records/24725364)
agrees with (see their `artist_pigments.csv`), but the paper instead uses PR83 as its pigment code, 
and its PR179 is Perylene Maroon, `#7D3645`.

The current hex codes are sourced from: 
- Titanium White (PW6), Ivory Black (PBk9): the paper, no conflict between color and pigment
- Cadmium Red Pale Hue: my tube is PY65+PR255, using the paper's Cadmium Red Light PR108 instead
- Alizarin Crimson Hue: name and pigment conflicts, preferred pigment and used Perylene Maroon PR179 from the paper
- Cadmium Yellow Hue -> Hansa Yellow: Cotman's is "PY97,PY65", no data in the paper, fallback to Hansa Yellow (252,211,0) from [Mixbox](https://github.com/scrtwpns/mixbox)
- Ultramarine: no conflict between name and pigment PB29, but the paper's PB29 is #4166F5 while Mixbox's ultramarine is (25,0,89). Using mixbox's arbitrarily.
- Lemon Yellow Hue (PY175): arbitrary, can't find data; in Cotman line it's a saturated bright light cool yellow, lighter than the lemon skin
- Cerulean Blue Hue (PB15): arbitrary, can't find data; in Cotman line it's a light cool blue, something between azure and blue

