# What is this

A color mixing practice that allows only 3+3 primaries plus white and black on purpose.
Made to help who enjoyed painting in digital, have some idea when they pick up a brush, 
but yet do not know how to mix the paints to get what they desire.

# Usage

Use [github page](https://0xfoo0.github.io/mixie/), or clone the repo and open the index.html file in browser. 
The interface should be intuitive enough: 
pick or randomly select a target color, hit start, and try to guess the closest color combo 
with the sliders on the right.

![Screenshot showing the entire interface](assets/screenshot.png)

No status is saved. If you think you broke anything, just refresh and it will reset.

Originally inspired by [colorfle](https://colorfle.com/practice/) (random target color, fixed candidate color ratios, with complex swatches)
and other sites like it,
this tool's intended
usage is that the user picks colors & their shares, and then checkes the mixing result before
making another attempt or review the answer. 
To make it less overwhelming though, there is also a live preview mode, and a debug mode where 
the program simply computes the best combo whenever user picks a color.  

Note that many colors are not reachable using these primaries plus w/b. 
The program will try to present the closest possible combo as the answer.  

