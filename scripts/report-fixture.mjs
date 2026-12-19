import { randomUUID } from 'node:crypto';

// Never copy arbitrary messages, names, identifiers or a substring of the note.
// Prefer a reviewed draft to a guessed nutrition target.
const words = new Set(('almond apple apples avocado bacon bagel banana beans beef black blueberries bread broccoli brown burger butter carrots cereal cheese chicken chocolate coffee corn cream egg eggs fries grilled ham honey juice latte lettuce milk noodles oat oatmeal orange pasta peanut pepper pizza plain pork potato potatoes protein rice salad salmon sandwich skim soup steak strawberry sweet taco tacos tea toast tofu tomato tuna turkey waffle water wheat white yogurt').split(' '));

export function reportFixture(props) {
  const tokens = String(props.foodKey ?? '').toLowerCase().split(/\s+/);
  const food = tokens.filter(word => words.has(word)).slice(0,8).join(' ');
  if (!food) throw Error('No approved food words');
  return { id:'report-' + randomUUID(), category:'report', turns:[{ text:food, expect:null }] };
}

export function draftReview(fixture) {
  return { active: false, action: 'review', recordMatch: fixture.turns[0].text,
    queryMatch: fixture.turns[0].text, note: 'Confirm the product and source before use.', reportRef: fixture.id };
}
