import { one, rows, slugify, setSetting } from '../src/db.js';

/* Sample posts, used by the automated tests only. Every figure comes from the campaign's published agenda
   (philipkaloki.com/agenda, read 28 December 2026). The wording is a draft for the campaign to approve. */
const CIDP = 'Makueni County Integrated Development Plans and the 2023–2027 ward participation record, as published in the Philip Kaloki Campaign’s agenda.';
const POSTS = [
  { title: 'Repair before drilling: why water comes first', topic: 'Water', figure: '26', caption: 'of 30 wards raised water scarcity',
    summary: 'Residents asked for water storage twice as often as they asked for new boreholes. Here is what the ward records show.', source: CIDP,
    body: `Makueni has built a great deal of water infrastructure. The task now is to keep it working and carry it home.

In the 2023–2027 planning cycle, residents of all 30 wards sent in 1,575 flagship project requests. One in every four was for water. County water coverage stands at about 45%, and the nearest source is, on average, about 4 km away.

## What the wards said

New supply is only part of the problem. Almost as many wards raised broken water assets as raised scarcity itself.

\`\`\`chart
Wards that raised each issue, out of 30
Water scarcity: 26/30
Broken water assets: 25/30
Water for production: 23/30
\`\`\`

## Storage over new boreholes

Requests for water storage outnumbered requests for new boreholes by two to one. Residents want water that is still there in the next dry season.

That suggests an order of work: get every water source running before a new one is drilled, then carry water the last kilometre to the home.

## Six steps we support

- Repair before drilling
- Maintenance money that cannot be diverted
- Storage that survives the rains
- Safe water, closer to home
- Schemes run by the people who use them
- Water for production` },
  { title: 'Inputs that arrive before the rain', topic: 'Farming', figure: '26', caption: 'of 30 wards asked for better inputs and extension',
    summary: 'Farm support that comes late is little help. What residents asked for, and why timing matters.', source: CIDP,
    body: `Most Makueni families depend on the land, and farming here is hard.

In the lower zones, rainfall can be as little as 300–400 mm a year. The upper zones get 800–1,200 mm, enough for dairy, horticulture and coffee. Across the county, 82% of households farm mainly to feed themselves.

## What residents asked for

\`\`\`chart
Wards that raised each issue, out of 30
Farm inputs and extension: 26/30
Livestock, pasture and veterinary care: 23/30
Drought and erratic rains: 22/30
\`\`\`

## Why timing matters

Seed that arrives after the rain has started is seed planted late. Support has to be planned around the season.

## What we support

- Inputs that arrive before the rain
- An extension officer every farmer can name and reach
- Better pasture and veterinary care` },
  { title: 'Who gets the money at harvest?', topic: 'Markets', figure: '22%', caption: 'of farming households produce for sale',
    summary: 'All 30 wards raised markets and prices. What storage could change at the farm gate.', source: CIDP,
    body: `Every one of Makueni’s 30 wards raised markets and prices.

Residents described the same pattern: prices fall at harvest, brokers take the margin, and a small farmer has no direct way to reach a bigger buyer. Only 22% of farming households currently produce for sale.

## Location is not the problem

Makueni sits on the Nairobi–Mombasa corridor and the Standard Gauge Railway, between two large consumer markets.

## What could change

A farmer with nowhere to store a crop has to sell on harvest day, whatever the price. Storage gives them the choice to wait. Selling together gives them more to bargain with.

## What we support

- Storage, so nobody is forced to sell on harvest day
- Collecting produce together and adding value to it
- Electricity where people trade` },
  { title: 'A clinic is only open if it is staffed', topic: 'Health', figure: '30', caption: 'of 30 wards raised health readiness',
    summary: 'Residents did not ask for more buildings. They asked for staff, drugs and laboratories.', source: CIDP,
    body: `All 30 wards raised health, and distance was not the main complaint.

The average distance to a health facility is already about 4.5 km. What residents raised was what they find inside: equipment, staff, drugs, laboratories, maternity space and referral. In some wards, only 20% of public facilities have a laboratory.

## There has been progress

Maternal deaths have fallen, and skilled delivery and immunisation have risen. The next step is making sure each facility can treat the people who reach it.

## What we support

- Staff on duty and drugs on the shelf
- Tests available close to home
- An ambulance trip that ends at a facility ready to treat the patient` },
  { title: 'What is a village cluster?', topic: 'Nduani', figure: '395', caption: 'village clusters across the county',
    summary: 'And why should it hold a budget? Development close to home, in plain words.', source: CIDP,
    body: `Nduani is home: where children sleep and where water is fetched. A village cluster is the level of planning closest to it.

## Where it fits

| Level | How many | What it does |
| --- | --- | --- |
| County | 1 | Policy and coordination |
| Sub-county | 6 | Larger flagship projects |
| Ward | 30 | Budget allocation and oversight |
| Village cluster | 395 | Managing local development |
| Village | About 3,828 | Communication and feedback |

The table shows the roles the campaign proposes for each level.

## Why give it a budget?

Residents of all 30 wards already name their own priority projects. Naming a project is not the same as being able to pay for it or check it.

## What we support

- The village cluster as the unit for planning
- Funding and training for Cluster Development Committees
- Ward offices that can solve problems without a trip to Wote` },
  { title: 'Why a title deed matters to a trader', topic: 'Markets', figure: '24', caption: 'of 30 wards raised land and planning',
    summary: 'Under a third of landowners held secure title in 2022. What that means for families and business.', source: CIDP,
    body: `In 2022, 31.6% of Makueni’s landowners held secure title. In 2018 it was 21.6%.

\`\`\`chart
Landowners with secure title
2018: 21.6%
2022: 31.6%
\`\`\`

## Why it matters

That is real progress, but most landowners are still without one. A title makes it easier to prove what is yours, to settle a dispute, and to invest in a plot with confidence.

Twenty-four of the 30 wards raised land and planning in their public forums.

## What we support

- Secure land for the people who live and trade on it
- Clear plans for market centres` }
];

export async function seed() {
  if (await one(`SELECT 1 FROM settings WHERE key = 'seeded'`) || await one('SELECT 1 FROM posts LIMIT 1')) return;
  for (const [i, p] of POSTS.entries()) {
    await rows(`INSERT INTO posts (slug, title, topic, figure, caption, summary, body, source, status, edited_name, live, live_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'published','Sample post',$9::jsonb, now() - ($10::int * interval '1 minute')) ON CONFLICT (slug) DO NOTHING`,
    slugify(p.title), p.title, p.topic, p.figure, p.caption, p.summary, p.body, p.source, JSON.stringify(p), i);
  }
  await rows(`INSERT INTO posts (slug, title, topic, figure, caption, edited_name) VALUES ($1,$2,'Water','25','of 30 wards raised broken water assets','Sample post') ON CONFLICT (slug) DO NOTHING`,
    slugify('Why do boreholes stop working?'), 'Why do boreholes stop working?');
  await setSetting('seeded', 'yes');
}
