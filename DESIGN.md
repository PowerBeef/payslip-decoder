# Interface design

## Visual language

Use the layout of a printed payslip to make the deposit distinct. Reserve the deep green background and fine curved linework for the amount and the example paper. The light palette uses a pale paper background (`#f2f6f5`), dark ink (`#102f35`), white surfaces and green accents (`#006c58`). Use the matching dark tokens in `source/src/style.css`. Keep print light.

Use the bundled Barlow family, tabular figures and aligned amounts. Keep the date close to its value. Write in sentence case. Labels and amounts must make sense without a chart or colour. For uncertain totals omit the proportional bar. Pair warnings with text and an icon.

## Layout and navigation

- Below 760 CSS pixels, use one column and a bottom bar with four destinations. Allow for the home indicator, keyboard and visible focus. Keep secondary actions in the menu.
- From 760 pixels, put navigation above the content and use adjacent summaries where space permits. From 1024 pixels, use a left rail. The reading order stays the same.
- Give primary controls a 44 pixel touch target. Use named disclosure rows with totals for secondary detail. Links reveal their destination and move focus there. Opening the original PDF is always an explicit choice.
- Leave room for long French labels, dates, missing fields and large values. Keep confirmation prompts near the decision they affect. Preserve the full breakdown when printing.

## Motion and verification

Show the final pay amount on the first frame. A brief 230 ms shift introduces views and expanded sections. The 680 ms reveal is limited to the chart and linework. Respect reduced motion and resource limits. Never replay an introduction while a reader is typing.

Use synthetic examples in English and French. Check light and dark themes, small phones, tablet rotation, desktop, offline launch, print and keyboard focus. Include an incomplete slip, a discrepancy, a multi-payment session and a tax comparison. Rebuild the site and run the checks in `CLAUDE.md` before publication.
