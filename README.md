# What is this

A color mixing practice that allows only 3+3 primaries plus white and black on purpose.
Made to help who enjoyed painting in digital, have some idea when they pick up a brush, 
but yet do not know how to mix the paints to get what they desire.

# Usage

Use [github page](https://0xfoo0.github.io/mixie/), or clone the repo and open the index.html file in browser. 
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


# Limitation / TODO

Many colors are not reachable using these primaries plus w/b. 
The program will try to present the closest possible combo as the answer.  
However, the current scoring method may not be the most desirable or of practical help.
For example, a vibrant purple will be approximated by ultramarine plus white
but reporting a dull purple might be more useful.

