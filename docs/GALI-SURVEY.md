# Gali survey from the satellite picture (22 Dec 2026)

Every road in the settlement between the highway and the nala was looked at on the satellite picture (Esri World Imagery, look-only) in the 2D layout view, 56 views at 8 screen pixels per metre, and its surface was painted with the marker tool. The strokes are in `data/reality/painted-roads.json`; `npm run map:build` moves each road onto the middle of its paint and takes its width from it. This page is the record of what was found. It is written by a scratch script from the built map, so it shows what the game now has.

**How exact is it?** The picture has about 0.3 m per pixel. A clear lane between two rows of roofs is read to about half a metre. Wide streets, lanes under trees and lanes in deep shadow are read to 1-2 m. The picture has no date on it. Nothing here was measured on the ground.

## In numbers

| Where the width comes from | Road pieces | Total length |
|---|---|---|
| painted from the satellite picture | 175 | 20.67 km |
| set by hand in roads.json | 12 | 4.52 km |
| survey (gap between traced houses) | 147 | 18.71 km |
| rule guess | 265 | 36.27 km |
| all roads on the map | 599 | 80.17 km |

Widths of the painted pieces:

| Width | Pieces | Length |
|---|---|---|
| under 2.75 m (narrow slit) | 12 | 1455 m |
| 2.75-3.25 m (the usual gali) | 108 | 11907 m |
| 3.25-4 m | 35 | 4556 m |
| 4-6 m | 9 | 1472 m |
| 6-9 m | 3 | 719 m |
| over 9 m (open street) | 8 | 559 m |

## Findings the owner should know

1. **Most galis are about 3 m.** Two thirds of the painted length is 2.75-3.25 m. The old rule guess was 4.5 m, later 3.5 m; the old survey had many at 5-11 m because bare roofs and empty plots were read as road.
2. **Some streets really are wide.** Two open east-west dirt streets about 12 m wide (views 6_3/6_4 and 2_1/2_2), a small chowk about 11 m (view 0_2), and a north-south road that is about 10 m for 110 m and then drops to 3.5 m (views 3_1/4_1). The lane south of the first wide street is 9.5 m, then 5.9 m, then 3.8 m (views 6_3/7_3).
3. **Three roads set by hand in `roads.json` do not match the picture along their whole length.** The paint is ignored for them, because hand corrections win; they are the owner's to change. (a) The market road (11 m): 11 m only in its middle; about 3.5-5 m at its north end (views 4_4, 5_4) and about 4 m at its south end down to the entry road (views 8_4, 9_4). (b) The north-south road the map draws 18.3 m wide: about 10-12 m between house fronts with trees in it, and only about 4 m in places (views 2_2, 3_2, 4_2, 5_3, 6_3, 7_2). (c) The entry road from the highway (11 m): the dirt road in the picture is about 7-8 m (views 8_5, 9_4).
4. **The road along the nala** is about 6.3-7 m of grey surface along its whole length (views 0_5 to 8_5). The builder guesses 7 m for it; the paint could not be applied because the road is one half of a road that `roads.json` splits.
5. **Missing from OSM, painted but not yet built:** a dirt track / walled walkway that runs north-south along the east edge of the houses, beside the open ground, from view 1_5 down to view 7_5 (about 550 m). The lanes end on it. Paint that has no OSM road within 4 m does nothing yet; turning it into a new road is the next step if wanted.
6. **OSM lines that were off:** in a few places OSM draws a lane 2.5-3.5 m away from the real one, over the roofs (views 2_1, 2_2, 4_3). The builder moved those roads onto the paint.
7. **Buildings still stand on roads.** About 370 traced building outlines overlap a road by more than 1 m2, the same as before the painting. The roads are now where the picture has them, so what is left is the outlines being off (they were traced by a machine from another picture). Nothing trims them yet.
8. **Not looked at:** the colony south-west of the highway and the colony east of the expressway. Their roads still use the rule guess.

## Roads wider than 5 m that the paint found

| Width | Length | Where (opens the layout view) |
|---|---|---|
| 12 m | 134 m | [OSM way 188607981](http://localhost:5173/layout.html#28.488982,77.311770,8) |
| 12 m | 192 m | [OSM way 188607993](http://localhost:5173/layout.html#28.486328,77.313478,8) |
| 11.1 m | 10 m | [OSM way 188608000](http://localhost:5173/layout.html#28.489012,77.309861,8) |
| 11 m | 42 m | [OSM way 191221699](http://localhost:5173/layout.html#28.490790,77.311829,8) |
| 10.8 m | 59 m | [OSM way 188607982](http://localhost:5173/layout.html#28.487773,77.311023,8) |
| 10 m | 51 m | [OSM way 188607982](http://localhost:5173/layout.html#28.488234,77.311044,8) |
| 9.5 m | 60 m | [OSM way 188607991](http://localhost:5173/layout.html#28.486065,77.313142,8) |
| 9.5 m | 10 m | [OSM way 191221853](http://localhost:5173/layout.html#28.490812,77.312022,8) |
| 8.1 m | 252 m | [OSM way 1314983975](http://localhost:5173/layout.html#28.491399,77.316903,8) |
| 8 m | 119 m | [OSM way 421943295](http://localhost:5173/layout.html#28.490664,77.317083,8) |
| 7.4 m | 348 m | [OSM way 188608000](http://localhost:5173/layout.html#28.490536,77.309919,8) |
| 6 m | 317 m | [OSM way 188608000](http://localhost:5173/layout.html#28.488166,77.309312,8) |
| 6 m | 30 m | [OSM way 188607991](http://localhost:5173/layout.html#28.485659,77.313149,8) |
| 5.7 m | 391 m | [OSM way 188607982](http://localhost:5173/layout.html#28.490051,77.311098,8) |

## Every road: length and width

A road whose width changes along its length is listed with each stretch. Sorted from north to south.

| OSM way | Kind | Length | Width (each stretch) | Width from | Where |
|---|---|---|---|---|---|
| 191221673 | gali | 79 m | 4 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.495474,77.311043,8) |
| 1342378742 | local | 24 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.495453,77.316492,8) |
| 403599382 | gali | 96 m | 4.7 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.495453,77.318341,8) |
| 760525682 | main | 126 m | 10 m | rule guess | [look](http://localhost:5173/layout.html#28.495444,77.302600,8) |
| 188616225 | gali | 59 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.495404,77.302218,8) |
| 191221844 | gali | 195 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.495378,77.313704,8) |
| 1247552537 | gali | 63 m | 4.4 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.495365,77.307908,8) |
| 191221766 | gali | 58 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.495359,77.312587,8) |
| 1061072285 | gali | 75 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.495358,77.312746,8) |
| 1224006358 | gali | 18 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.495336,77.306258,8) |
| 421967773 | gali | 46 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.495329,77.307134,8) |
| 421967780 | gali | 7 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.495328,77.305911,8) |
| 421967788 | gali | 54 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.495322,77.306626,8) |
| 1072185984 | gali | 57 m | 4.8 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.495300,77.305247,8) |
| 421967799 | gali | 68 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.495289,77.305760,8) |
| 1061072291 | local | 23 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.495252,77.314872,8) |
| 1224006042 | gali | 89 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.495235,77.304878,8) |
| 421967801 | gali | 55 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.495234,77.304568,8) |
| 1224006357 | gali | 32 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.495216,77.306141,8) |
| 1582272730 | gali | 44 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.495191,77.311294,8) |
| 421967789 | gali | 55 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.495185,77.304370,8) |
| 191221787 | gali | 175 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.495180,77.313787,8) |
| 421949641 | gali | 227 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.495169,77.308651,8) |
| 421949710 | gali | 58 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.495142,77.306885,8) |
| 421937306 | gali | 153 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.495120,77.317955,8) |
| 421949741 | gali | 122 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.495108,77.307106,8) |
| 421967796 | gali | 58 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.495075,77.306336,8) |
| 421967795 | gali | 150 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.495059,77.305106,8) |
| 191221858 | gali | 150 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.495037,77.312376,8) |
| 1061072292 | local | 25 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.495034,77.314882,8) |
| 1224004448 | gali | 29 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.494997,77.303961,8) |
| 1534259444 | gali | 103 m | 5.3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494964,77.307780,8) |
| 191221863 | gali | 215 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.494957,77.310599,8) |
| 421949726 | gali | 146 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494956,77.307976,8) |
| 1464359199 | gali | 37 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.494953,77.317891,8) |
| 1247551825 | gali | 26 m | 3.2 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494941,77.306089,8) |
| 191221780 | gali | 159 m | 4.6 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494926,77.313865,8) |
| 1582272731 | gali | 63 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.494890,77.311350,8) |
| 1224006041 | gali | 156 m | 3.9 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494885,77.304290,8) |
| 678109791 | main | 129 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.494815,77.302778,8) |
| 421949640 | gali | 263 m | 4 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494814,77.306485,8) |
| 421949686 | gali | 186 m | 5.1 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494807,77.308439,8) |
| 191221753 | gali | 48 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.494772,77.312574,8) |
| 421949677 | gali | 175 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494763,77.308668,8) |
| 722082955 | local | 174 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.494748,77.303024,8) |
| 421937315 | gali | 122 m | 3.7 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494743,77.317204,8) |
| 421949723 | gali | 140 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.494741,77.307356,8) |
| 1061072290 | local | 45 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.494718,77.314917,8) |
| 421949669 | gali | 51 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494694,77.309563,8) |
| 191221857 | gali | 102 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.494675,77.313226,8) |
| 1072185986 | gali | 43 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.494634,77.306664,8) |
| 1072185988 | gali | 43 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.494615,77.306906,8) |
| 1072216437 | gali | 51 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.494569,77.318510,8) |
| 188610269 | gali | 111 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494553,77.313227,8) |
| 421949739 | gali | 158 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.494540,77.309261,8) |
| 1075994245 | gali | 99 m | 3.5 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494519,77.314439,8) |
| 1069916321 | gali | 10 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.494501,77.302733,8) |
| 191221840 | gali | 73 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494496,77.312382,8) |
| 1072185985 | gali | 108 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494424,77.307055,8) |
| 1076248786 | gali | 55 m | 5.3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494423,77.306151,8) |
| 421949725 | gali | 87 m | 5.1 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494418,77.305867,8) |
| 421949704 | gali | 66 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.494411,77.305186,8) |
| 421949678 | gali | 89 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.494409,77.307147,8) |
| 421937390 | gali | 121 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494345,77.317225,8) |
| 188610292 | gali | 326 m | 5.1 m for 203 m, 3.3 m for 123 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494344,77.313914,8) |
| 421949696 | gali | 409 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.494339,77.308223,8) |
| 191221790 | gali | 88 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494300,77.312324,8) |
| 1072185993 | gali | 28 m | 3.1 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494259,77.309610,8) |
| 421949709 | gali | 43 m | 4.3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494252,77.306425,8) |
| 191221675 | gali | 257 m | 4.2 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494233,77.312759,8) |
| 188610258 | gali | 128 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494225,77.314123,8) |
| 1072185989 | gali | 46 m | 4.3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494214,77.306876,8) |
| 1075652414 | local | 224 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.494212,77.316621,8) |
| 1072216438 | gali | 53 m | 3.4 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494166,77.318485,8) |
| 1582277067 | gali | 35 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.494127,77.311470,8) |
| 1076342391 | local | 226 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.494126,77.303467,8) |
| 1072186002 | gali | 19 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.494118,77.311744,8) |
| 1589442298 | gali | 85 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.494103,77.317567,8) |
| 188610286 | gali | 240 m | 3.2 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494103,77.309590,8) |
| 1072216439 | gali | 59 m | 3.5 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494101,77.316942,8) |
| 191221837 | gali | 90 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494100,77.312298,8) |
| 191221848 | gali | 156 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.494053,77.314057,8) |
| 421949737 | gali | 144 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.494037,77.304873,8) |
| 1076021613 | gali | 97 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.494035,77.305502,8) |
| 421949675 | gali | 52 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493996,77.307423,8) |
| 1072186001 | gali | 77 m | 4.6 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.493970,77.313000,8) |
| 421949698 | gali | 58 m | 3.5 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.493943,77.309149,8) |
| 749961530 | main | 55 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.493917,77.302988,8) |
| 1582277068 | gali | 99 m | 3.6 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.493906,77.311775,8) |
| 1224006040 | gali | 42 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493904,77.305839,8) |
| 191221825 | gali | 44 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.493901,77.312514,8) |
| 1282721541 | main | 8 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.493883,77.303487,8) |
| 421949682 | gali | 65 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.493861,77.307663,8) |
| 594082008 | main | 267 m | 10 m | rule guess | [look](http://localhost:5173/layout.html#28.493841,77.303484,8) |
| 421949644 | gali | 192 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493838,77.307063,8) |
| 1464359200 | gali | 92 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493832,77.317649,8) |
| 421937378 | gali | 51 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.493832,77.318451,8) |
| 191221893 | gali | 155 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493817,77.312280,8) |
| 191221816 | gali | 165 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.493797,77.314050,8) |
| 421949666 | gali | 48 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493791,77.306839,8) |
| 421949703 | gali | 80 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493751,77.307896,8) |
| 1582276736 | gali | 40 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493714,77.309121,8) |
| 191221839 | gali | 138 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.493708,77.312089,8) |
| 421949692 | gali | 87 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493705,77.308044,8) |
| 421937354 | gali | 131 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.493696,77.317351,8) |
| 1464359201 | gali | 69 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493684,77.318390,8) |
| 421949717 | gali | 109 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493662,77.305655,8) |
| 1247553396 | gali | 35 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493598,77.307307,8) |
| 191221814 | gali | 177 m | 5.2 m for 59 m, 3 m for 118 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.493577,77.314184,8) |
| 1076016891 | gali | 136 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.493572,77.312085,8) |
| 191221885 | gali | 128 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493534,77.310809,8) |
| 421949648 | gali | 80 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493523,77.308675,8) |
| 188610228 | local | 78 m | 6.5 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.493518,77.309782,8) |
| 421943362 | gali | 202 m | 5.4 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.493460,77.317925,8) |
| 421949667 | gali | 46 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493436,77.307341,8) |
| 191221807 | gali | 132 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.493430,77.312082,8) |
| 1072186003 | gali | 73 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.493417,77.313497,8) |
| 188616214 | gali | 124 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493402,77.302531,8) |
| 1247553080 | gali | 60 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493401,77.307467,8) |
| 421949729 | gali | 154 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493399,77.308065,8) |
| 191221709 | gali | 42 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493383,77.310874,8) |
| 172380604 | local | 436 m | 6 m | rule guess | [look](http://localhost:5173/layout.html#28.493354,77.303152,8) |
| 421943383 | gali | 156 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.493337,77.317856,8) |
| 191221783 | gali | 148 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.493291,77.312008,8) |
| 1445398718 | main | 20 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.493281,77.316375,8) |
| 191221810 | gali | 182 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.493268,77.314039,8) |
| 1247553079 | gali | 96 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493261,77.307865,8) |
| 1072185990 | gali | 54 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493256,77.308319,8) |
| 191221682 | gali | 74 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493230,77.310606,8) |
| 421943355 | gali | 21 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493230,77.317135,8) |
| 191221677 | gali | 385 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493154,77.312783,8) |
| 749654825 | main | 118 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.493146,77.303158,8) |
| 421943382 | gali | 74 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493136,77.317064,8) |
| 421967728 | gali | 88 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.493135,77.309635,8) |
| 191221854 | gali | 165 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.493071,77.312425,8) |
| 421949720 | gali | 123 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493046,77.307355,8) |
| 1076016890 | gali | 72 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493044,77.311125,8) |
| 1076049608 | gali | 248 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.493018,77.304442,8) |
| 191221835 | gali | 206 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.493012,77.314086,8) |
| 421967753 | gali | 35 m | 3.4 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492995,77.309042,8) |
| 421967792 | gali | 87 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.492987,77.309330,8) |
| 421949655 | gali | 59 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.492968,77.307765,8) |
| 170455027 | main | 646 m | 12 m | rule guess | [look](http://localhost:5173/layout.html#28.492939,77.303553,8) |
| 421943370 | gali | 73 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.492937,77.317062,8) |
| 191221718 | gali | 74 m | 3.3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492904,77.311511,8) |
| 1075652413 | local | 103 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.492894,77.316726,8) |
| 421967786 | gali | 58 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.492889,77.308935,8) |
| 1061072289 | local | 382 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.492863,77.315142,8) |
| 191221836 | gali | 157 m | 5 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492837,77.313944,8) |
| 1072186005 | gali | 27 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.492826,77.309197,8) |
| 421949685 | gali | 92 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.492783,77.306530,8) |
| 1061072283 | gali | 26 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.492777,77.310612,8) |
| 1224011050 | gali | 62 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.492768,77.304159,8) |
| 191221843 | gali | 156 m | 3.1 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492755,77.311968,8) |
| 1076024913 | gali | 62 m | 5.5 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492735,77.309637,8) |
| 421943384 | gali | 192 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492707,77.318035,8) |
| 682195895 | footpath | 5 m | 2 m | rule guess | [look](http://localhost:5173/layout.html#28.492691,77.303444,8) |
| 682195896 | footpath | 27 m | 2 m | rule guess | [look](http://localhost:5173/layout.html#28.492687,77.303305,8) |
| 188607967 | local | 141 m | 7.1 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492661,77.309968,8) |
| 188610262 | gali | 240 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492660,77.313533,8) |
| 191221760 | gali | 114 m | 3 m for 57 m, 5.4 m for 57 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492653,77.310710,8) |
| 421949651 | gali | 65 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.492642,77.306744,8) |
| 682195897 | footpath | 5 m | 2 m | rule guess | [look](http://localhost:5173/layout.html#28.492638,77.303178,8) |
| 421949679 | gali | 66 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492630,77.306989,8) |
| 1184652573 | main | 606 m | 12 m | rule guess | [look](http://localhost:5173/layout.html#28.492605,77.303439,8) |
| 1072186006 | gali | 26 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.492585,77.309339,8) |
| 1527521166 | gali | 74 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.492551,77.304212,8) |
| 191221799 | gali | 153 m | 3.4 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492542,77.311960,8) |
| 1307182064 | gali | 27 m | 3.5 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492536,77.310148,8) |
| 421943356 | gali | 188 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492530,77.317788,8) |
| 700494931 | local | 323 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.492526,77.303538,8) |
| 421967725 | gali | 58 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492517,77.309668,8) |
| 1307182063 | gali | 87 m | 3.3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492472,77.310829,8) |
| 188607972 | gali | 70 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.492469,77.311130,8) |
| 1307182062 | gali | 50 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.492446,77.310554,8) |
| 188610261 | gali | 246 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492428,77.314034,8) |
| 191221841 | gali | 59 m | 3.7 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492374,77.312332,8) |
| 421943342 | gali | 57 m | 3.1 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492369,77.317061,8) |
| 421949745 | gali | 114 m | 3.3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492341,77.306860,8) |
| 421967755 | gali | 91 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492285,77.308075,8) |
| 191221770 | gali | 65 m | 4.1 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492284,77.311441,8) |
| 1061072284 | gali | 24 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.492266,77.311923,8) |
| 188607986 | gali | 161 m | 5.5 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492255,77.308556,8) |
| 1582279882 | gali | 54 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.492210,77.314995,8) |
| 191221724 | gali | 143 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492189,77.313236,8) |
| 421943354 | gali | 50 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.492166,77.317039,8) |
| 188607980 | local | 125 m | 8.4 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492163,77.310773,8) |
| 421967790 | gali | 138 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492103,77.309340,8) |
| 421949687 | gali | 58 m | 4.9 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492097,77.307085,8) |
| 191221678 | gali | 63 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.492090,77.312283,8) |
| 421967777 | gali | 130 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492071,77.309649,8) |
| 1072186016 | gali | 106 m | 4 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492060,77.314474,8) |
| 191221842 | gali | 146 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492030,77.313234,8) |
| 421949724 | gali | 144 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.492029,77.304673,8) |
| 421967772 | gali | 116 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492028,77.307915,8) |
| 1072186014 | gali | 114 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.492007,77.314593,8) |
| 188600272 | local | 257 m | 6 m | rule guess | [look](http://localhost:5173/layout.html#28.491943,77.303932,8) |
| 421949671 | gali | 76 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.491923,77.306839,8) |
| 172380601 | main | 277 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.491907,77.303973,8) |
| 421967784 | gali | 41 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.491896,77.309220,8) |
| 191221833 | gali | 150 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.491893,77.313120,8) |
| 191221701 | gali | 70 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.491878,77.310230,8) |
| 188607950 | local | 596 m | 5.4 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.491855,77.307141,8) |
| 191221847 | gali | 43 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.491795,77.312266,8) |
| 421949712 | gali | 75 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.491775,77.305165,8) |
| 191221879 | gali | 220 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.491764,77.312021,8) |
| 421949660 | gali | 60 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.491727,77.306764,8) |
| 421967735 | gali | 134 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.491715,77.309251,8) |
| 1076029924 | gali | 149 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.491673,77.308033,8) |
| 421943307 | gali | 179 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.491608,77.317777,8) |
| 421949743 | gali | 134 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.491574,77.304853,8) |
| 191221707 | gali | 138 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.491571,77.310402,8) |
| 421967729 | gali | 133 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.491562,77.309255,8) |
| 191221776 | gali | 143 m | 4 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.491543,77.310821,8) |
| 421949645 | gali | 40 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.491509,77.306660,8) |
| 1072186012 | gali | 46 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.491493,77.312765,8) |
| 191221834 | gali | 232 m | 5 m for 87 m, 3 m for 58 m, 5 m for 87 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.491457,77.314731,8) |
| 1529709273 | gali | 29 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.491458,77.304677,8) |
| 191221728 | gali | 68 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.491451,77.311483,8) |
| 191221702 | gali | 166 m | 3.5 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.491446,77.310628,8) |
| 421967758 | gali | 68 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.491442,77.307425,8) |
| 1072216422 | gali | 17 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.491440,77.318773,8) |
| 191221852 | gali | 114 m | 2.8 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.491415,77.312436,8) |
| 421943323 | gali | 177 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.491401,77.317940,8) |
| 1314983975 | local | 645 m | 8.1 m for 252 m, 4.1 m for 393 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488455,77.317254,8) |
| 421967763 | gali | 131 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.491397,77.309263,8) |
| 1220214604 | gali | 67 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.491358,77.308381,8) |
| 421967770 | gali | 82 m | 4.5 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.491343,77.307769,8) |
| 1529709274 | gali | 9 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.491292,77.304712,8) |
| 191221793 | gali | 243 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.491292,77.314077,8) |
| 191221674 | gali | 238 m | 3.3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.491287,77.314062,8) |
| 421949661 | gali | 86 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.491256,77.305161,8) |
| 188616223 | main | 687 m | 10 m | rule guess | [look](http://localhost:5173/layout.html#28.491234,77.303456,8) |
| 421967759 | gali | 130 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.491210,77.309267,8) |
| 421967778 | gali | 35 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.491196,77.306793,8) |
| 421943348 | gali | 163 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.491179,77.317971,8) |
| 191221811 | gali | 76 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.491153,77.312820,8) |
| 1072216435 | gali | 59 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.491117,77.318074,8) |
| 1072216433 | gali | 11 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.491099,77.316990,8) |
| 191221797 | gali | 161 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.491066,77.314290,8) |
| 1220214605 | gali | 20 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.491052,77.308511,8) |
| 421943325 | gali | 159 m | 4.2 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.491040,77.317970,8) |
| 1247553858 | gali | 21 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.491030,77.306046,8) |
| 1308264229 | gali | 26 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.491029,77.306936,8) |
| 421967752 | gali | 128 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.491026,77.309269,8) |
| 1072186013 | gali | 46 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.491004,77.312579,8) |
| 760459708 | local | 50 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.490991,77.303869,8) |
| 1076024914 | gali | 179 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.490984,77.307047,8) |
| 403599387 | local | 997 m | 3.7 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490973,77.318676,8) |
| 421949719 | gali | 147 m | 5 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.490963,77.304941,8) |
| 760459707 | local | 18 m | 6 m | rule guess | [look](http://localhost:5173/layout.html#28.490957,77.303699,8) |
| 421967783 | gali | 81 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.490933,77.307544,8) |
| 421967723 | gali | 275 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490917,77.308697,8) |
| 421949734 | gali | 95 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.490905,77.304799,8) |
| 191221758 | gali | 82 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490883,77.314470,8) |
| 421967785 | gali | 59 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.490871,77.306425,8) |
| 421943335 | gali | 157 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490859,77.317973,8) |
| 421949713 | gali | 23 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.490851,77.306048,8) |
| 421967757 | gali | 129 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490851,77.309265,8) |
| 760021976 | local | 16 m | 6 m | rule guess | [look](http://localhost:5173/layout.html#28.490830,77.303775,8) |
| 191221853 | gali | 204 m | 9.5 m for 10 m, 3 m for 194 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490803,77.312751,8) |
| 191221699 | gali | 83 m | 11 m for 42 m, 3.3 m for 41 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490790,77.311829,8) |
| 421967762 | gali | 35 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.490781,77.306877,8) |
| 421967740 | gali | 147 m | 3.4 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.490744,77.308142,8) |
| 421943334 | gali | 157 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490723,77.317881,8) |
| 191221768 | gali | 116 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490698,77.310538,8) |
| 421943295 | gali | 296 m | 8 m for 119 m, 4 m for 177 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489118,77.317331,8) |
| 191221685 | gali | 131 m | 2.8 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490663,77.314722,8) |
| 421967761 | gali | 130 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490644,77.309260,8) |
| 1218420942 | main | 1085 m | 12 m | rule guess | [look](http://localhost:5173/layout.html#28.490643,77.316700,8) |
| 700494930 | local | 62 m | 6 m | rule guess | [look](http://localhost:5173/layout.html#28.490620,77.303807,8) |
| 421967741 | gali | 74 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.490618,77.307424,8) |
| 587123749 | local | 39 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.490605,77.303928,8) |
| 421949690 | gali | 33 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.490595,77.305218,8) |
| 581239044 | local | 22 m | 6 m | rule guess | [look](http://localhost:5173/layout.html#28.490578,77.304126,8) |
| 1247562046 | gali | 31 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490560,77.318869,8) |
| 188608000 | local | 675 m | 6 m for 317 m, 11.1 m for 10 m, 7.4 m for 348 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490536,77.309919,8) |
| 421967743 | gali | 86 m | 3.3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.490532,77.308368,8) |
| 421943358 | gali | 156 m | 3.3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490520,77.317858,8) |
| 191221849 | gali | 367 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490501,77.313202,8) |
| 1072186011 | gali | 41 m | 2.8 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490490,77.310592,8) |
| 1072186008 | gali | 45 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.490478,77.308362,8) |
| 421967750 | gali | 130 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490441,77.309365,8) |
| 421967767 | gali | 79 m | 3.9 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.490439,77.307432,8) |
| 421967787 | gali | 71 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.490422,77.306532,8) |
| 1320128440 | main | 1085 m | 12 m | rule guess | [look](http://localhost:5173/layout.html#28.490404,77.316865,8) |
| 421943320 | gali | 2 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.490355,77.317099,8) |
| 421967774 | gali | 49 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.490349,77.306097,8) |
| 421943361 | gali | 155 m | 3.5 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490347,77.317843,8) |
| 191221851 | gali | 116 m | 3.2 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490328,77.310608,8) |
| 421967751 | gali | 67 m | 3.8 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.490322,77.307360,8) |
| 191221883 | gali | 375 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490301,77.312891,8) |
| 581239045 | main | 80 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.490256,77.304376,8) |
| 188607951 | gali | 37 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.490235,77.305221,8) |
| 1415575912 | local | 125 m | 6 m | rule guess | [look](http://localhost:5173/layout.html#28.490173,77.304329,8) |
| 1072186010 | gali | 32 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.490158,77.308597,8) |
| 421943371 | gali | 154 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490152,77.317860,8) |
| 749654826 | main | 424 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.490144,77.303828,8) |
| 191221684 | gali | 54 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490079,77.312003,8) |
| 188607982 | local | 661 m | 5.7 m for 391 m, 10 m for 51 m, 10.8 m for 59 m, 3.7 m for 159 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490051,77.311098,8) |
| 1164727874 | main | 662 m | 10 m | rule guess | [look](http://localhost:5173/layout.html#28.490047,77.304425,8) |
| 188607998 | gali | 464 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490045,77.307456,8) |
| 191221695 | gali | 165 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.490025,77.314185,8) |
| 191221683 | gali | 69 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489924,77.310268,8) |
| 1072216436 | gali | 69 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489883,77.317899,8) |
| 421943314 | gali | 45 m | 3.4 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489881,77.318456,8) |
| 421967745 | gali | 44 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.489823,77.305324,8) |
| 191221875 | gali | 430 m | 3.4 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489815,77.313696,8) |
| 191221801 | gali | 115 m | 2.5 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489812,77.310814,8) |
| 421967760 | gali | 48 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.489802,77.308255,8) |
| 421967746 | gali | 62 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489798,77.309598,8) |
| 188616194 | gali | 31 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.489742,77.302116,8) |
| 191221856 | gali | 125 m | 2.9 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489724,77.313340,8) |
| 421967736 | gali | 45 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.489690,77.305318,8) |
| 191221714 | gali | 69 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489682,77.310268,8) |
| 1072186017 | gali | 29 m | 2.8 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489681,77.314290,8) |
| 191221738 | gali | 86 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489680,77.314263,8) |
| 421967798 | gali | 75 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.489654,77.305548,8) |
| 421967747 | gali | 90 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.489635,77.307099,8) |
| 421967737 | gali | 95 m | 3.4 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.489630,77.305941,8) |
| 421967764 | gali | 99 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.489625,77.306327,8) |
| 421967749 | gali | 95 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.489623,77.306651,8) |
| 421967756 | gali | 97 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.489619,77.306103,8) |
| 421967766 | gali | 87 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.489618,77.307371,8) |
| 421967776 | gali | 87 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.489596,77.307900,8) |
| 191221826 | gali | 70 m | 4.3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489586,77.314688,8) |
| 191221846 | gali | 73 m | 3.6 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489585,77.313808,8) |
| 421967775 | gali | 197 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489565,77.308651,8) |
| 421967730 | gali | 89 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.489555,77.307606,8) |
| 191221737 | gali | 129 m | 3.3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489552,77.311752,8) |
| 421967738 | gali | 118 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.489513,77.306883,8) |
| 421967742 | gali | 42 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.489494,77.305335,8) |
| 191221693 | gali | 72 m | 2.8 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489482,77.313585,8) |
| 191221877 | gali | 181 m | 2.7 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489464,77.310611,8) |
| 191221681 | gali | 70 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489432,77.310261,8) |
| 1072188501 | gali | 105 m | 4 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489421,77.318065,8) |
| 1282728434 | main | 187 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.489373,77.304191,8) |
| 191221679 | gali | 45 m | 2.8 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489358,77.314053,8) |
| 191221762 | gali | 45 m | 2.9 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489350,77.314283,8) |
| 191221855 | local | 68 m | 18.3 m | set by hand in roads.json | [look](http://localhost:5173/layout.html#28.489348,77.312462,8) |
| 191221756 | gali | 135 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489303,77.311780,8) |
| 191221838 | gali | 46 m | 3.3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489297,77.310843,8) |
| 1072186018 | gali | 104 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489220,77.309330,8) |
| 188616201 | gali | 235 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.489215,77.302312,8) |
| 191221694 | gali | 74 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489211,77.310239,8) |
| 191221696 | gali | 35 m | 2.5 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489191,77.312649,8) |
| 1072186024 | gali | 107 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.489184,77.306104,8) |
| 191221868 | gali | 136 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489153,77.314034,8) |
| 188616193 | gali | 163 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.489078,77.303423,8) |
| 698572470 | main | 195 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.489074,77.304520,8) |
| 191221791 | gali | 69 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489037,77.312728,8) |
| 421967754 | gali | 105 m | 3.4 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.489028,77.309309,8) |
| 1066358564 | gali | 229 m | 4.2 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.488994,77.307471,8) |
| 188607981 | gali | 134 m | 12 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488982,77.311770,8) |
| 421943350 | gali | 57 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488876,77.317679,8) |
| 188607969 | gali | 237 m | 3.6 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488825,77.313844,8) |
| 1076069282 | gali | 62 m | 4 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488822,77.315259,8) |
| 1582290315 | gali | 54 m | 3.3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488807,77.309574,8) |
| 1076069283 | gali | 6 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.488806,77.314913,8) |
| 661418779 | gali | 278 m | 3.7 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.488777,77.308540,8) |
| 191221750 | gali | 137 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488766,77.310155,8) |
| 421943345 | gali | 46 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488736,77.318331,8) |
| 188607965 | gali | 135 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488719,77.311822,8) |
| 421943313 | gali | 54 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488716,77.317693,8) |
| 1171070970 | gali | 26 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488711,77.309919,8) |
| 661418777 | gali | 109 m | 4.1 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488661,77.309325,8) |
| 188607974 | gali | 226 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488629,77.313612,8) |
| 421943366 | gali | 99 m | 3.5 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488622,77.317968,8) |
| 1061072282 | gali | 24 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.488597,77.308675,8) |
| 1072186020 | gali | 57 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488582,77.310710,8) |
| 1072188502 | gali | 41 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.488582,77.318843,8) |
| 421943392 | gali | 142 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488530,77.318029,8) |
| 188607970 | gali | 137 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488509,77.311752,8) |
| -188607999 | local | 721 m | 6.5 m | set by hand in roads.json | [look](http://localhost:5173/layout.html#28.488494,77.315604,8) |
| 1582298625 | gali | 240 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488393,77.314038,8) |
| 1342384161 | local | 1539 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.488369,77.316797,8) |
| 421943308 | gali | 45 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.488322,77.318422,8) |
| 1247559005 | gali | 48 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488308,77.318184,8) |
| 1072186021 | gali | 79 m | 2.9 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488292,77.309253,8) |
| 749961527 | main | 22 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.488289,77.304508,8) |
| 188607987 | gali | 352 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488284,77.312641,8) |
| 1282728435 | main | 23 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.488257,77.304269,8) |
| 188616174 | gali | 88 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.488177,77.303443,8) |
| 188610281 | gali | 141 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488158,77.310317,8) |
| 188616209 | gali | 181 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.488149,77.302989,8) |
| 1072186019 | gali | 65 m | 3.2 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488096,77.309867,8) |
| 188607976 | gali | 228 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488064,77.313595,8) |
| 1582298627 | gali | 21 m | 3.1 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.488053,77.314868,8) |
| 1247543684 | gali | 44 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.488013,77.308334,8) |
| 188607996 | gali | 139 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487996,77.311795,8) |
| 421943337 | gali | 108 m | 3.5 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487963,77.318110,8) |
| 1072186022 | gali | 64 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487888,77.309682,8) |
| 1582298626 | gali | 12 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487842,77.315050,8) |
| 188607956 | gali | 251 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487839,77.313962,8) |
| 188607959 | gali | 137 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487839,77.311724,8) |
| 188610215 | gali | 58 m | 2.8 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487834,77.310540,8) |
| 421943322 | gali | 95 m | 4.2 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.487753,77.318198,8) |
| 403599386 | gali | 52 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.487747,77.318945,8) |
| 1164727873 | main | 203 m | 10 m | rule guess | [look](http://localhost:5173/layout.html#28.487722,77.304206,8) |
| 1076044710 | gali | 45 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.487706,77.308993,8) |
| 1582298624 | gali | 85 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487684,77.311985,8) |
| 188610264 | gali | 84 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487681,77.310264,8) |
| 1582298628 | gali | 36 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487673,77.314216,8) |
| 1582293597 | gali | 34 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487654,77.309967,8) |
| 191222003 | local | 299 m | 18.3 m | set by hand in roads.json | [look](http://localhost:5173/layout.html#28.487627,77.312482,8) |
| 1307180831 | gali | 69 m | 3.5 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487600,77.309700,8) |
| 421943297 | gali | 100 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.487588,77.318166,8) |
| 1076009683 | gali | 99 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487576,77.310451,8) |
| 1504444811 | local | 13 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.487548,77.307785,8) |
| 188607997 | gali | 400 m | 3.2 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487520,77.313415,8) |
| 1076069284 | gali | 53 m | 5 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487519,77.315427,8) |
| 1076069285 | gali | 5 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.487505,77.315131,8) |
| 843178843 | main | 939 m | 12 m | rule guess | [look](http://localhost:5173/layout.html#28.487505,77.304337,8) |
| 1307180830 | gali | 56 m | 3.5 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487493,77.309400,8) |
| 421943316 | gali | 98 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.487464,77.318175,8) |
| 1100590977 | local | 227 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.487361,77.303054,8) |
| 1076002381 | gali | 109 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487354,77.310393,8) |
| 188607983 | gali | 149 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487323,77.311779,8) |
| 1072188511 | gali | 56 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487302,77.313476,8) |
| 188607955 | gali | 62 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487301,77.312872,8) |
| 387683750 | main | 929 m | 12 m | rule guess | [look](http://localhost:5173/layout.html#28.487262,77.304544,8) |
| 1072186023 | gali | 21 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487254,77.310241,8) |
| 421943353 | gali | 69 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.487236,77.318047,8) |
| 1103799092 | gali | 79 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.487227,77.318763,8) |
| 188607973 | gali | 114 m | 4 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487189,77.314493,8) |
| 1076004377 | gali | 88 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487151,77.310463,8) |
| 188610279 | gali | 51 m | 2.5 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487142,77.313894,8) |
| 188607995 | local | 83 m | 11 m | set by hand in roads.json | [look](http://localhost:5173/layout.html#28.487113,77.314515,8) |
| 188607988 | gali | 149 m | 2.5 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487100,77.311786,8) |
| 188607968 | gali | 132 m | 2.5 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487091,77.313222,8) |
| 421943340 | gali | 41 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.487071,77.317953,8) |
| 188600179 | gali | 108 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.487059,77.307470,8) |
| 749961531 | main | 51 m | 10 m | rule guess | [look](http://localhost:5173/layout.html#28.487016,77.304490,8) |
| 1076004376 | gali | 71 m | 3.3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.487008,77.310627,8) |
| 188607994 | gali | 149 m | 2.6 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.486972,77.311783,8) |
| 188607961 | gali | 66 m | 2.9 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.486940,77.314850,8) |
| 188600258 | gali | 180 m | 4.3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.486899,77.306639,8) |
| 188607954 | gali | 64 m | 2.9 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.486831,77.310756,8) |
| 188600262 | gali | 156 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.486804,77.307179,8) |
| 188607957 | gali | 149 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.486797,77.311767,8) |
| 188607966 | gali | 191 m | 3.1 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.486767,77.313621,8) |
| 188607985 | gali | 70 m | 3.5 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.486748,77.314809,8) |
| 213101448 | gali | 114 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.486732,77.318221,8) |
| 1342384160 | local | 61 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.486677,77.317671,8) |
| 188607971 | gali | 149 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.486619,77.311802,8) |
| 188607962 | gali | 191 m | 3.1 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.486567,77.313536,8) |
| 1072188510 | gali | 48 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.486557,77.313301,8) |
| 188610251 | gali | 59 m | 3.3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.486553,77.314788,8) |
| 1061072281 | gali | 49 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.486546,77.308242,8) |
| 188607990 | local | 39 m | 11 m | set by hand in roads.json | [look](http://localhost:5173/layout.html#28.486539,77.314487,8) |
| 1075947838 | gali | 25 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.486536,77.318050,8) |
| 188600298 | gali | 475 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.486471,77.309268,8) |
| 188607979 | gali | 149 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.486446,77.311755,8) |
| 1193622224 | gali | 55 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.486412,77.309169,8) |
| 1504444812 | main | 8 m | 6 m | rule guess | [look](http://localhost:5173/layout.html#28.486391,77.310305,8) |
| 188607993 | gali | 192 m | 12 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.486328,77.313478,8) |
| 188607975 | gali | 85 m | 3.1 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.486327,77.314910,8) |
| 1076069287 | gali | 4 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.486325,77.315365,8) |
| 1076069286 | gali | 42 m | 3.5 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.486324,77.315601,8) |
| 1459805802 | gali | 41 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.486273,77.310306,8) |
| 405314940 | gali | 120 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.486263,77.317620,8) |
| 188610253 | gali | 40 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.486229,77.311529,8) |
| 188610254 | gali | 77 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.486220,77.312126,8) |
| 188607964 | gali | 60 m | 3.1 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.486118,77.314778,8) |
| 1075936239 | local | 113 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.486091,77.317494,8) |
| 188607991 | gali | 221 m | 3.8 m for 131 m, 6 m for 30 m, 9.5 m for 60 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.484907,77.313196,8) |
| 188610214 | gali | 110 m | 2.6 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.486046,77.313698,8) |
| 188610244 | gali | 74 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.486028,77.312123,8) |
| 188600143 | gali | 80 m | 3.9 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.485992,77.308203,8) |
| 421791376 | gali | 152 m | 3.4 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.485988,77.318066,8) |
| 188607949 | local | 120 m | 11 m | set by hand in roads.json | [look](http://localhost:5173/layout.html#28.485967,77.314464,8) |
| 188610284 | gali | 110 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.485952,77.311720,8) |
| 188607977 | gali | 99 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.485921,77.314968,8) |
| 1061072278 | gali | 142 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.485850,77.306891,8) |
| 188610245 | gali | 110 m | 2.6 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.485839,77.313502,8) |
| 1248002623 | gali | 111 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.485833,77.313941,8) |
| 1248002622 | gali | 111 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.485831,77.314176,8) |
| 188610255 | gali | 73 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.485825,77.312121,8) |
| 421791355 | gali | 151 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.485749,77.318234,8) |
| 421791393 | gali | 149 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.485736,77.318419,8) |
| 188607978 | gali | 94 m | 3.4 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.485707,77.314934,8) |
| 421791399 | gali | 141 m | 3.9 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.485698,77.318655,8) |
| 1105780781 | main | 1291 m | 12 m | set by hand in roads.json | [look](http://localhost:5173/layout.html#28.485647,77.310225,8) |
| 188600280 | gali | 190 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.485596,77.308527,8) |
| 188607992 | local | 164 m | 18.3 m | set by hand in roads.json | [look](http://localhost:5173/layout.html#28.485575,77.312450,8) |
| 1342384170 | local | 44 m | 6 m | rule guess | [look](http://localhost:5173/layout.html#28.485569,77.317323,8) |
| 1061072279 | gali | 124 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.485541,77.306703,8) |
| 188607958 | gali | 103 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.485504,77.314976,8) |
| 1072188508 | gali | 138 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.485492,77.307416,8) |
| 1306306858 | main | 1318 m | 12 m | set by hand in roads.json | [look](http://localhost:5173/layout.html#28.485423,77.310786,8) |
| 1072188509 | gali | 27 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.485401,77.312332,8) |
| 1072188507 | gali | 53 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.485374,77.305123,8) |
| 1248002621 | gali | 77 m | 3.5 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.485338,77.313569,8) |
| 188600085 | gali | 731 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.485333,77.309691,8) |
| 1248002825 | gali | 23 m | 3.6 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.485329,77.314055,8) |
| 1248002827 | gali | 27 m | 3.6 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.485320,77.314308,8) |
| 188607984 | gali | 97 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.485303,77.314941,8) |
| 188610242 | gali | 156 m | 2.7 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.485296,77.312723,8) |
| 188600153 | gali | 125 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.485276,77.308469,8) |
| 188600252 | gali | 200 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.485211,77.309118,8) |
| 1504444808 | local | 873 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.485156,77.311398,8) |
| 188610220 | gali | 62 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.485135,77.313472,8) |
| 188607953 | gali | 99 m | 4.1 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.485106,77.314946,8) |
| 421791416 | gali | 271 m | 3.1 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.485095,77.318840,8) |
| 421791337 | gali | 143 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.485064,77.318363,8) |
| 421967748 | gali | 51 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.485060,77.306349,8) |
| 1248002826 | local | 68 m | 11 m | set by hand in roads.json | [look](http://localhost:5173/layout.html#28.484989,77.314434,8) |
| 188610277 | gali | 59 m | 3.3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.484928,77.313513,8) |
| 188607963 | gali | 98 m | 3.2 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.484909,77.314939,8) |
| 188600148 | gali | 160 m | 3.3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.484847,77.308334,8) |
| 188610278 | gali | 140 m | 3.6 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.484843,77.313930,8) |
| 172338157 | local | 706 m | 8.4 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.484711,77.306237,8) |
| 188607960 | gali | 103 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.484676,77.314988,8) |
| 1072180691 | gali | 213 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.484666,77.303254,8) |
| 188610267 | gali | 148 m | 2.9 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.484659,77.314156,8) |
| 188610238 | gali | 40 m | 2.8 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.484621,77.313448,8) |
| 1247987851 | gali | 26 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.484583,77.304374,8) |
| 188610249 | gali | 60 m | 2.8 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.484515,77.313685,8) |
| 1061072280 | gali | 74 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.484486,77.306702,8) |
| 188610240 | gali | 44 m | 3.2 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.484472,77.315256,8) |
| 170455189 | main | 522 m | 9 m | rule guess | [look](http://localhost:5173/layout.html#28.484430,77.304534,8) |
| 188610256 | gali | 58 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.484409,77.315013,8) |
| 188607989 | local | 97 m | 11 m | set by hand in roads.json | [look](http://localhost:5173/layout.html#28.484376,77.314357,8) |
| 188600276 | gali | 434 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.484368,77.308849,8) |
| 188610225 | gali | 68 m | 2.8 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.484367,77.314834,8) |
| 1072186030 | gali | 191 m | 2.4 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.484357,77.313338,8) |
| 188610230 | gali | 76 m | 2.6 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.484336,77.314691,8) |
| 188600268 | gali | 302 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.484280,77.309697,8) |
| 581239046 | main | 613 m | 9 m | rule guess | [look](http://localhost:5173/layout.html#28.484260,77.304998,8) |
| 1072186029 | gali | 59 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.484239,77.311609,8) |
| 1248006301 | gali | 86 m | 3 m for 20 m, 5 m for 10 m, 3 m for 57 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.484201,77.313728,8) |
| 421791343 | gali | 48 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.484143,77.318358,8) |
| 421791349 | gali | 49 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.484143,77.318603,8) |
| 1063494766 | gali | 138 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.484109,77.305708,8) |
| 188607999 | local | 254 m | 11 m | set by hand in roads.json | [look](http://localhost:5173/layout.html#28.484107,77.314965,8) |
| 1075991037 | gali | 118 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.483993,77.304126,8) |
| 405314935 | gali | 129 m | 3.4 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.483920,77.318493,8) |
| 1248006300 | gali | 28 m | 3 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.483863,77.314135,8) |
| 1072186032 | gali | 67 m | 3.5 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.483829,77.314716,8) |
| 188600138 | gali | 261 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.483782,77.308393,8) |
| 421791348 | gali | 49 m | 5.3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.483699,77.318617,8) |
| 421791371 | gali | 50 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.483698,77.318364,8) |
| 421791352 | gali | 48 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.483696,77.318817,8) |
| 405314938 | local | 399 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.483629,77.317744,8) |
| 661548752 | gali | 43 m | 3.5 m | painted from the satellite picture | [look](http://localhost:5173/layout.html#28.483471,77.314314,8) |
| 1075967963 | gali | 136 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.483364,77.311625,8) |
| 1342384163 | main | 424 m | 12 m | rule guess | [look](http://localhost:5173/layout.html#28.483350,77.317626,8) |
| 1342384162 | main | 417 m | 12 m | rule guess | [look](http://localhost:5173/layout.html#28.483349,77.317494,8) |
| 188600210 | gali | 246 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.483325,77.308588,8) |
| 1459805803 | gali | 314 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.483317,77.313062,8) |
| 1282810502 | main | 13 m | 6 m | rule guess | [look](http://localhost:5173/layout.html#28.483310,77.313858,8) |
| 1282810504 | gali | 9 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.483299,77.314144,8) |
| 1282810503 | gali | 9 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.483235,77.314085,8) |
| 1072180687 | gali | 104 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.483124,77.302072,8) |
| 188600113 | gali | 49 m | 5.1 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.483110,77.308680,8) |
| 188600284 | gali | 271 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.483102,77.307320,8) |
| 421791357 | gali | 54 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.483051,77.318987,8) |
| 188600158 | gali | 248 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.482977,77.311027,8) |
| 188600236 | gali | 293 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.482919,77.309149,8) |
| 1459805804 | gali | 5 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.482872,77.313522,8) |
| 188600264 | gali | 310 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.482853,77.310451,8) |
| 896891673 | footpath | 29 m | 2 m | rule guess | [look](http://localhost:5173/layout.html#28.482853,77.314367,8) |
| 421774663 | gali | 111 m | 3 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.482802,77.318415,8) |
| 1075991034 | gali | 185 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.482753,77.306092,8) |
| 897235409 | footpath | 28 m | 2 m | rule guess | [look](http://localhost:5173/layout.html#28.482712,77.314527,8) |
| 1072180689 | gali | 159 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.482685,77.303249,8) |
| 896891674 | footpath | 27 m | 2 m | rule guess | [look](http://localhost:5173/layout.html#28.482643,77.314345,8) |
| 421791405 | gali | 118 m | 3.9 m | survey (gap between traced houses) | [look](http://localhost:5173/layout.html#28.482597,77.318494,8) |
| 1504444809 | local | 127 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.482514,77.314443,8) |
| 188600155 | gali | 280 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.482506,77.309455,8) |
| 188600088 | local | 13 m | 7 m | rule guess | [look](http://localhost:5173/layout.html#28.482459,77.314116,8) |
| 188600282 | gali | 159 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.482436,77.313010,8) |
| 421791412 | gali | 118 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.482393,77.318496,8) |
| 188600212 | gali | 185 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.482359,77.311924,8) |
| 1247510794 | gali | 68 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.482357,77.304370,8) |
| 1076027649 | gali | 109 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.482341,77.302523,8) |
| 188600239 | gali | 48 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.482316,77.309871,8) |
| 405314936 | gali | 112 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.482229,77.318525,8) |
| 1247510792 | gali | 46 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.482173,77.304027,8) |
| 188600120 | gali | 203 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.482021,77.308848,8) |
| 1247510793 | gali | 115 m | 3.5 m | rule guess | [look](http://localhost:5173/layout.html#28.482011,77.303427,8) |

## What was seen in each view

Views are numbered row_column over the map box, row 0 in the north, column 0 in the west; each is 128 m by 96 m. Positions in a note (x=…, y=…) are pixels of that view as the layout view shows it at 8 pixels per metre in a 1211 x 908 window.

- **[View 0_0](http://localhost:5173/layout.html#28.495066,77.302654,8)** (7 strokes, try 1): north-south road at x=855 is a dirt road about 7.5-8 m wide with trees at its north end and parked cars (matches the map 8 m); four lanes west of it about 3 m; the lane at y=583 carries on west of where OSM ends it (x=228) to the edge of the view
- **[View 0_1](http://localhost:5173/layout.html#28.495066,77.303799,8)** (9 strokes, try 1): north-south road at x=890 a reddish dirt road about 6 m; trees at its north end and a big tree at x=960-1130,y=520-680; lanes 2.4-3.2 m
- **[View 0_2](http://localhost:5173/layout.html#28.495066,77.304944,8)** (7 strokes, try 1): GENUINELY WIDE: the lane at y=165-278 opens into a small open chowk about 11 m wide between x=235 and x=650 (dirt, three cars parked, a big tree at its west end), then carries on east as a 3 m lane; other lanes about 3 m
- **[View 0_3](http://localhost:5173/layout.html#28.495066,77.306088,8)** (5 strokes, try 1): three east-west lanes about 3 m; an empty reddish plot with a tree at x=210-400,y=320-480
- **[View 0_4](http://localhost:5173/layout.html#28.495066,77.307233,8)** (7 strokes, try 1): lanes about 3 m; the lane at y=335-348 looks about 1.5 m north of the OSM line, unsure by 1 m; a small car park at x=280-410,y=565-740
- **[View 0_5](http://localhost:5173/layout.html#28.495066,77.308378,8)** (3 strokes, try 1): canal road about 6.3 m with a garbage-covered bank; the lane at y=362 runs under trees for its last 150 px to the canal road (width carried through); trees and a sandy patch between the houses and the canal road
- **[View 0_7](http://localhost:5173/layout.html#28.495066,77.310667,8)** (7 strokes, try 1): EAST COLONY (outer, read once, less carefully): lanes 3-3.5 m; the service road along the expressway is a dirt strip about 8 m wide with cars parked on it (map 3.5 m); a blue roof stands on the line of the lane at y=490, the lane starts east of it
- **[View 0_8](http://localhost:5173/layout.html#28.495066,77.311812,8)** (7 strokes, try 1): EAST COLONY: north-south lane about 3.5 m at x=488; east of it mostly trees, sheds and a pool-blue roof; a dirt lane going east at y=266 is not in OSM
- **[View 1_0](http://localhost:5173/layout.html#28.494306,77.302654,8)** (7 strokes, try 1): the 8 m north-south dirt road continues (about 7.5-8 m, trees along its east side at y=280-520); a small dirt yard with parked cars at x=600-800,y=470-600; lanes about 3 m
- **[View 1_1](http://localhost:5173/layout.html#28.494306,77.303799,8)** (7 strokes, try 1): north-south road at x=880 is a reddish dirt road about 5.5-6 m with blue shop awnings along its west side; the two lanes west of it are narrow slits, about 2.4-2.6 m (map says 4 m); POSSIBLE lane missing from OSM: dark east-west band east of the road at y=140-165, unsure
- **[View 1_2](http://localhost:5173/layout.html#28.494306,77.304944,8)** (3 strokes, try 1): a big parking yard with about 25 cars and a tree (x=200-410,y=90-390) beside a large building; an empty reddish plot (x=900-1100,y=450-580); thick trees at x=1030-1211,y=100-400; lanes about 3-3.4 m
- **[View 1_3](http://localhost:5173/layout.html#28.494306,77.306088,8)** (4 strokes, try 1): a park-like green plot with trees (x=60-450,y=460-880) next to a large U-shaped building (x=460-740,y=540-880, looks like a school); thick trees north-west (x=0-330,y=100-400); a car park (x=330-500,y=100-300); trees on the corner at x=860-1000,y=460-640; lanes about 3 m
- **[View 1_4](http://localhost:5173/layout.html#28.494306,77.307233,8)** (7 strokes, try 1): regular grid of lanes, 2.8-3.5 m, one north-south lane (x=1027) about 4.2 m
- **[View 1_5](http://localhost:5173/layout.html#28.494306,77.308378,8)** (4 strokes, try 1): road from the houses to the canal road about 4 m with cars parked at its west end; dense trees north of it (x=340-620,y=0-440); the walled walkway (missing from OSM) starts here at the road and runs south at x=350; about 10 cars parked on the canal road west verge (y=500-800); canal road 6.3 m
- **[View 1_7](http://localhost:5173/layout.html#28.494306,77.310667,8)** (4 strokes, try 1): EAST COLONY: the paved road at x=0-80 is the expressway service road; the map lane beside it is a rough dirt verge with rubble and parked cars, painted 4 m, UNSURE; a scrap yard at x=640-930,y=590-690; lanes 3-4 m
- **[View 1_8](http://localhost:5173/layout.html#28.494306,77.311812,8)** (5 strokes, try 1): EAST COLONY: north-south dirt lane about 3.8 m at x=490; east of it big sheds, trees and a pink building; a dirt lane going east at y=472 is not in OSM
- **[View 2_0](http://localhost:5173/layout.html#28.493547,77.302654,8)** (8 strokes, try 1): the north-south dirt road narrows here to about 6-6.5 m (map 8 m) and winds a little; lanes about 3-3.4 m; a diagonal lane in the south-west corner about 3.5 m
- **[View 2_1](http://localhost:5173/layout.html#28.493547,77.303799,8)** (11 strokes, try 2): second try after checking against the bare picture: the lanes at y=164 (east) and y=268-286 (west) really lie 2.5-3.5 m north of where OSM draws them; the open dirt strip east of the road at y=430-545 IS the 12 m wide street seen in the next view; north-south road at x=868 about 6 m south of y=195 and 4.5 m north of it; the lane the map draws 4.6 m (x=430) is about 2.8 m
- **[View 2_2](http://localhost:5173/layout.html#28.493547,77.304944,8)** (5 strokes, try 1): GENUINELY WIDE: the east-west street at y=440-560 is an open dirt street about 12 m wide with trees, a red-roofed stall/tent and parked vehicles (map: a 3.5 m lane along its south side). The lane at y=160 really lies about 3.5 m north of where OSM draws it (OSM line runs over the roofs of the south row). Entry road (set by hand): about 10 m at y=440-760 but only about 4 m north of y=430
- **[View 2_3](http://localhost:5173/layout.html#28.493547,77.306088,8)** (6 strokes, try 1): lanes 2.6-3 m; the three short north-south lanes are narrow dark slits about 2.6 m and each lies about 1 m off the OSM line; a big white-roofed building and a clump of trees at the top (x=150-740,y=0-90)
- **[View 2_4](http://localhost:5173/layout.html#28.493547,77.307233,8)** (6 strokes, try 1): the lane at y=680 is a bit wider than most, about 4.2 m (map 4.5); north-south lanes at x=213 and x=1026 about 4 m (map 4.7-4.8), the two between them about 2.8-3 m
- **[View 2_5](http://localhost:5173/layout.html#28.493547,77.308378,8)** (3 strokes, try 1): MISSING FROM OSM: a walled walkway/track curving along the west side of the fenced field (x=355 at the top, bending south-west at y=330-500 to x=185), it joins the dirt track further south; the field: grass with a sandy strip down the middle, a wall on its east and south sides, a clump of big trees at x=170-340,y=20-290; the road from the houses to the canal road about 4 m, partly under trees; canal road 6.3 m with a wide garbage-covered bank beside the canal; trucks parked on its west verge at y=150 and y=520
- **[View 2_7](http://localhost:5173/layout.html#28.493547,77.310667,8)** (3 strokes, try 2): EAST COLONY: beside the service road a bare earth strip about 20 m wide; the map lane along it could not be placed, left unpainted; a walled garden with a pool, lawn and round seats (a banquet lawn?) at x=320-920,y=160-500; lanes 3-3.5 m
- **[View 2_8](http://localhost:5173/layout.html#28.493547,77.311812,8)** (3 strokes, try 1): EAST COLONY: north-south dirt lane about 3.8 m; a lane going east at y=248 is not in OSM; a green field at x=560-960,y=670-900; bigger houses with gardens here
- **[View 3_0](http://localhost:5173/layout.html#28.492787,77.302654,8)** (6 strokes, try 1): the grid turns diagonal here: the north-south dirt road bends south-west towards the highway, about 6 m (map 8 m); the lane the map calls 4.6 m is a reddish dirt lane about 4.5 m; the diagonal lanes about 3 m
- **[View 3_1](http://localhost:5173/layout.html#28.492787,77.303799,8)** (10 strokes, try 1): the north-south lane at x=835-862: about 4.5 m at the top of this view, opening to about 10 m south of y=200 (trees stand in it at y=500-780), unsure by 2 m; an empty reddish plot with rubble at x=590-830,y=90-190; the other lanes about 3 m
- **[View 3_2](http://localhost:5173/layout.html#28.492787,77.304944,8)** (4 strokes, try 1): three lanes about 3 m, the bottom one has an S-bend at x=430-530; entry road here a reddish dirt road about 10-11 m between house fronts with a few trees on its west side (map: 18.3 m, set by hand)
- **[View 3_3](http://localhost:5173/layout.html#28.492787,77.306088,8)** (4 strokes, try 1): four parallel east-west lanes, all about 3 m, clear dark bands between roof rows
- **[View 3_4](http://localhost:5173/layout.html#28.492787,77.307233,8)** (4 strokes, try 1): the same four lanes carry on east, all about 3 m
- **[View 3_5](http://localhost:5173/layout.html#28.492787,77.308378,8)** (3 strokes, try 1): MISSING FROM OSM: the dirt track along the east edge of the houses continues north (x=170-300), about 3.5 m, the lanes end on it; east of it a big green field with sandy patches, a small walled plot with a white-roofed building and a red-roofed shrine-like corner at x=660,y=370, rubble at x=400,y=600; a thick row of trees along the west side of the canal road; canal road about 6.3 m
- **[View 3_7](http://localhost:5173/layout.html#28.492787,77.310667,8)** (6 strokes, try 1): EAST COLONY: lanes 3-3.5 m (the one the map calls 4.7 m is about 3.5); a sandy open plot at x=240-440,y=220-908 between the service road and the houses; the lane beside the service road is its paved shoulder, about 4 m, with cars parked at the top
- **[View 4_0](http://localhost:5173/layout.html#28.492027,77.302654,8)** (6 strokes, try 1): beside the highway: the dirt road reaches the highway apron in deep shadow (width about 5.5 m, unsure by 1.5 m); a tree-lined lane about 3.5 m looping round a big blue-roofed building; a paved strip about 3.5 m in front of that building along the highway verge, with cars parked on the verge
- **[View 4_1](http://localhost:5173/layout.html#28.492027,77.303799,8)** (9 strokes, try 2): GENUINELY WIDE THEN NARROW: the north-south lane at x=808 is about 10 m wide north of the cross lane at y=420 (sunlit dirt on its west half, house shadow on its east half - first try wrongly counted only the sunlit half) and narrows to about 3.5 m south of it; width unsure by 2 m. POSSIBLE lane not in OSM: dark north-south gap at x=490 from y=0 to y=400
- **[View 4_2](http://localhost:5173/layout.html#28.492027,77.304944,8)** (5 strokes, try 1): four east-west lanes about 3 m; the entry road (set by hand, 18.3 m in the map) is here a strip about 12 m between house fronts with a row of big trees down the middle/west side and a dirt track on its east side
- **[View 4_3](http://localhost:5173/layout.html#28.492027,77.306088,8)** (3 strokes, try 1): three east-west lanes about 3 m, lying 1-1.5 m north of where the map had the top one; the dark lines halfway between lanes are the backs of back-to-back houses, not lanes
- **[View 4_4](http://localhost:5173/layout.html#28.492027,77.307233,8)** (6 strokes, try 1): IMPORTANT, MARKET ROAD: at its north end (y=490-800 here) it is a narrow lane about 3.5 m between house walls, the map draws 11 m (set by hand); it does not continue north of the cross lane at y=470. The cross lane at y=808 is about 3.8 m (map says 5.2). POSSIBLE lane not in OSM: dark strip at x=590 from y=490 to y=790, unsure
- **[View 4_5](http://localhost:5173/layout.html#28.492027,77.308378,8)** (6 strokes, try 1): the east-west road from the houses to the canal road is about 5-6 m wide with cars parked along its south side (map says 3.5); MISSING FROM OSM: dirt track north-south along the east edge of the houses (x=300-410), about 3.5 m; north of the road a fenced green field with trees along its south and east sides, south of it a bare sandy ground; canal road about 6.3 m with a garbage-strewn bank between it and the canal
- **[View 5_1](http://localhost:5173/layout.html#28.491268,77.303799,8)** (9 strokes, try 1): the lane the map draws 4.8 m wide (y=200) looks about 3.2 m in the picture, its west end is under trees; diagonal lane about 2.8 m, runs in a long shadow so its width is unsure (+-1 m); north-south lane at x=810 unsure below y=600 (trees)
- **[View 5_2](http://localhost:5173/layout.html#28.491268,77.304944,8)** (5 strokes, try 1): five parallel east-west lanes, all about 2.6-3 m; a patch of trees / open plot at x=280-470, y=420-800 between lanes 3 and 5 (lane 4 passes under the trees, width carried through from both sides)
- **[View 5_3](http://localhost:5173/layout.html#28.491268,77.306088,8)** (5 strokes, try 1): wide north-south road at the left is about 9 m between house fronts in the picture (the map draws it about 19 m); POSSIBLE back lane not in OSM: dark east-west band at y=240 between the two rows of houses, unsure if lane or just shadow
- **[View 5_4](http://localhost:5173/layout.html#28.491268,77.307233,8)** (11 strokes, try 1): market road here is about 5 m at the north end of the view and widens to about 10 m at the south end (it is set to 11 m by hand in roads.json, so the builder ignores this paint for now); top lane at y=104 lies under the focus-area dashed line, unsure
- **[View 5_5](http://localhost:5173/layout.html#28.491268,77.308378,8)** (4 strokes, try 1): canal-side road about 7 m of grey surface; MISSING FROM OSM: a dirt track runs north-south along the west edge of the open ground (from about x=420,y=0 to x=600,y=850); open ground with a pond-like green patch between the houses and the canal road
- **[View 5_6](http://localhost:5173/layout.html#28.491268,77.309522,8)** (0 strokes, try 1): no galis: the two canals with a strip of trees between them, then the expressway side road
- **[View 6_1](http://localhost:5173/layout.html#28.490508,77.303799,8)** (1 strokes, try 1): mostly the highway (set by hand, left alone); the lane mouth onto the highway is an open dirt apron about 4 m of track, unsure; car parking and a shed on the far side of the highway not painted
- **[View 6_2](http://localhost:5173/layout.html#28.490508,77.304944,8)** (5 strokes, try 1): all lanes here about 3 m; the north-south lane bends south-west to the highway below y=640 between a long shed and trees
- **[View 6_3](http://localhost:5173/layout.html#28.490508,77.306088,8)** (8 strokes, try 1): GENUINELY WIDE: the east-west street at the top (y=45-175) is an open dirt street about 12-13 m wide with parked cars and trees, the map has it as a 3.5 m lane along its south side; the north-south lane at x=650 is about 9.5 m wide for its first 50 m (cars parked along its west side, open yard beside it) then narrows to about 6 m; the western wide road narrows from about 7 m to about 4 m south of y=330 (the map draws 18 m, it is set by hand so paint is ignored there) - unsure, shadows; the lanes at x=300, 998, 1172 are narrow, about 2.6 m
- **[View 6_4](http://localhost:5173/layout.html#28.490508,77.307233,8)** (8 strokes, try 1): the 12 m open street continues east to the market road; market road here about 10-11 m between house fronts (matches the 11 m set by hand); the three north-south lanes about 2.6-3 m
- **[View 6_5](http://localhost:5173/layout.html#28.490508,77.308378,8)** (8 strokes, try 1): MISSING FROM OSM: (1) dirt track north-south along the west edge of the open ground, with parked vehicles, joins the lanes ends (x=640-790); (2) the lane at y=760 carries on east as a dirt path to the canal road. Open ground between the houses and the canal road: grass, a big tent/shed with a pink and yellow roof at x=895,y=380, trees along its south and east. Canal road about 7 m
- **[View 7_2](http://localhost:5173/layout.html#28.489748,77.304944,8)** (2 strokes, try 1): mostly highway. ENTRY ROAD (set by hand at 18.3 m, left alone): in the picture the driven lane is a dark strip about 4 m wide along the east side (x=1100-1130) with an open parking area with cars to its west (x=1010-1100, y=90-270), so road plus parking is about 12 m; south of y=500 houses with light roofs stand where the map draws the road curving to the highway, could not make out the real line there - UNSURE, worth the owner checking
- **[View 7_3](http://localhost:5173/layout.html#28.489748,77.306088,8)** (8 strokes, try 1): the lane at x=668 is a light dirt lane about 4-5 m with a row of trees along its west side; others about 2.6-3.3 m
- **[View 7_4](http://localhost:5173/layout.html#28.489748,77.307233,8)** (9 strokes, try 1): market road 11-12 m between house fronts; the lane east of it at y=595 is wider than its neighbours, about 5 m; cross lane at y=365 about 3.6 m (deep shadow, +-0.7 m)
- **[View 7_5](http://localhost:5173/layout.html#28.489748,77.308378,8)** (7 strokes, try 1): MISSING FROM OSM: the dirt track along the west edge of the open ground continues south here (x=770-830, reddish earth), all four lanes end on it. Open ground: sandy patch in the middle, shrubs and trees to the north and east, a rubble/garbage heap at x=1020,y=790, a blue shed roof at x=1050,y=870. Canal road about 6.5 m
- **[View 8_3](http://localhost:5173/layout.html#28.488989,77.306088,8)** (4 strokes, try 2): two diagonal lanes running south-east parallel to the highway: the outer one (next to a row of small low houses on the highway verge) is narrow, about 2.4 m; the inner one about 3 m. Trees on the verge at x=300,y=170 and x=640,y=620. Second try only moved the lane at x=1165 one metre east after seeing it in the next view
- **[View 8_4](http://localhost:5173/layout.html#28.488989,77.307233,8)** (8 strokes, try 1): IMPORTANT, MARKET ROAD: it is about 11 m wide only down to y=150 (just south of the cross lane); from y=250 southwards it is a narrow lane about 4 m between house walls (dark strip x=700-745), but the map draws it 11 m all the way because roads.json sets it by hand - the paint is ignored there, the owner should decide. Lane at x=322 about 4.2 m (map says 4.8); lane at x=1012-1035 unsure by 1 m
- **[View 8_5](http://localhost:5173/layout.html#28.488989,77.308378,8)** (4 strokes, try 1): NALA ROAD AREA (for the next job): the nala road (set by hand, 11 m in the map) is a dirt road about 7-8 m wide running from south-west (x=180,y=790) to north-east (x=1100,y=420) where it bends north into the canal road; north of it: a grey concrete yard with a small white-roofed structure (x=620-780,y=340-480), big trees (x=700-880,y=130-470), a sandy plot (x=880-1080,y=300-400), a large blue shed (x=990-1110,y=60-170) with cars parked south of it; south of it: a compound with two round tanks (x=380-700,y=680-908, looks like a pump house / treatment plant), bare earth with scattered rubble and garbage, and a dark green pond with a curved wall on its east side (x=930-1140,y=560-800)
- **[View 9_3](http://localhost:5173/layout.html#28.488229,77.306088,8)** (0 strokes, try 1): no galis: the highway, a long blue-roofed shed on its south-west side, trees and a small pond beyond
- **[View 9_4](http://localhost:5173/layout.html#28.488229,77.307233,8)** (5 strokes, try 1): NALA ROAD AREA: the nala itself shows as a dark narrow channel (about 3 m) along the north side of the nala road from x=780,y=310 to x=1211,y=95; south of the road: a dirt car park with about 15 cars (x=440-800,y=380-700), a small blue shed (x=760,y=480), a long blue-roofed shed (x=350-620,y=600-908), a paved strip about 3.5 m wide with a fence line along it (the orange road), the big grey treatment-plant building (x=1040-1211,y=380-700) in grass. The market road reaches the nala road as a 4-5 m lane, not 11 m
- **[View 9_5](http://localhost:5173/layout.html#28.488229,77.308378,8)** (0 strokes, try 1): NALA ROAD AREA, no galis: treatment-plant compound (two grey buildings, two transformer-like yards with pipes at x=250,y=270 and x=390,y=390, a paved strip, a boundary wall running from x=820,y=170 south-west to x=130,y=870); east of the wall a big pond covered in green algae (x=380-950,y=270-908); north-east and east of the pond bare ground covered with rubble and garbage heaps, a small blue-roofed hut at x=1050,y=530
