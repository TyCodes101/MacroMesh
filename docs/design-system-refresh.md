# MacroMesh look

The look both apps share: a plain page, hairlines between sections instead of cards, one blue for anything you can tap, and drawn food for color.

## Rules

- No boxes around content. A section starts with a hairline and its text sits on the page. Filled gray (`field`) is for things you type in or tap, and for a short notice that has to stand apart.
- One accent, `#1F47B8` in light mode and `#9DB7FF` in dark. Protein, carbs and fat have their own colors, used only on their bars, including History's.
- Today opens on the one block of color: a blue band (`dayBand`) with the calories left over a shelf of today's foods. The shelf's board fills as the calories do. Nothing else gets a filled background like it.
- Motion shows what changed: a saved meal drops onto the shelf, totals count to their new value, bars grow from where they were. Nothing moves with reduced motion on.
- On the web, small changes take `--mm-fast`, things that open or arrive take `--mm-base`, both with `--mm-ease`. Menus, dialogs and amounts use recipes from transitions.dev, copied into `app/globals.css`. `npx transitions-dev add <name> --dir /tmp/transitions` prints more of them. Copy the part you need and keep our tokens; don't add a component library for motion.
- After a save the review clears itself and Today opens. No "Saved" screen waits to be dismissed.
- Figtree everywhere, with tabular figures for numbers. It ships with the iPhone app in `Fonts/` under the SIL Open Font License.
- Every food and meal is one row: picture, name, a quiet line, calories on the right. An estimate shows as "~440" in gray, so nobody has to open it to see that it is one.
- Write plain sentences. No middle dots between facts, no capitals for labels.
- Delete text a person can act without: sublabels, slogans, headings above headings. Say each fact once per screen and use one word for each thing.
- A button names exactly what it does ("Save changes", "Look up barcode"). One filled button per screen.
- Leave out numbers nobody acts on, and hide a section or fact that has nothing in it. Long lists stop at five with "Show more".
- A trust word appears on a saved meal only when something in it is estimated or needs review. Review and food search always name the source.
- Bars and chart marks are square, lines are straight, and a single point still shows. No icons, gradients or badges as decoration.
- A screen that loads keeps its final layout, and picking a day or tab never changes font weight. On the web, the chosen day lives in the address.
- Text follows the person's size setting, rows stack at large sizes, and controls are at least 44 points.
- On the web, number fields use `NumberInput`, so a person can empty one and type. If an action in a dialog fails, the reason shows in that dialog; the page behind it can't be seen. Success is a short toast.

## Where it lives

- iPhone: tokens, type and shared pieces in `ios/CalorieCompass/MacroMeshDesign.swift`, rows and bars in `MacroMeshComponents.swift`.
- Web: tokens in `app/globals.css`.
- Food pictures: `lib/food-icons/food-icons.json` holds the drawings and the words that pick them. The web app imports it and the iPhone app bundles the same file. `lib/food-icons/match.ts` and `FoodIcon.swift` apply the same matching rules, and `cases.json` lists names with the picture each should get. A food we don't know gets a plain plate, never a near miss.
