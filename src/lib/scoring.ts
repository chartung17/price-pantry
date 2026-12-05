import type { BaselineItem, ExtractedDeal, NormalizedUnit } from "../types";
import { convertQuantity, convertUnitPrice, normalizeRawUnit, roundUnitPrice } from "./units";

export type DealVerdict = "stock_up" | "good" | "fair" | "skip" | "no_baseline";

export interface UserBaselineOverride {
  store_brand_baseline?: number;
  name_brand_baseline?: number;
  unit?: NormalizedUnit;
  brand_overrides?: Record<string, number>;
}

export interface ScoringPreferences {
  /** Global toggle: true = compare name-brand against name-brand/brand baseline; false = compare everything to cheapest/store brand */
  brandMatters: boolean;
  /** Per-canonical-item override: true = force brand-matters, false = force store-brand */
  perItemBrandPreference?: Record<string, boolean>;
  includeLoyalty: boolean;
  includeMultiBuy: boolean;
}

export interface ScoredDeal extends ExtractedDeal {
  verdict: DealVerdict;
  verdict_label: string;
  savings_pct: number | null;
  effective_baseline: number | null;
  baseline_unit: NormalizedUnit;
  comparable_unit_price: number;
  baseline_source: string | null;
  compared_against: "brand_override" | "name_brand" | "store_brand" | "ad_regular" | "none";
  brand_matters_applied: boolean;
  filtered_out_reason: "loyalty" | "multi_buy" | null;
  size_estimated?: boolean;
  estimated_package_label?: string | null;
}

export function normalizeBrandKey(brand: string | null | undefined): string {
  if (!brand) return "";
  return brand
    .trim()
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/\s+/g, " ");
}

export function slugifyItemName(name: string | null | undefined): string {
  if (!name) return "";
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
}

/**
 * Typical weight (in oz) per single count (`ct`) for count-baselined items
 * that grocery ads also frequently list by weight (e.g., "12 oz Hamburger Buns",
 * "16 oz Tortillas", "12.3 oz Eggo Waffles", "$1.99/lb Avocados").
 */
const TYPICAL_OZ_PER_COUNT: Record<string, number> = {
  tortillas_flour: 1.6,
  buns_rolls: 1.5,
  bagels_muffins: 3.3,
  granola_bars: 1.4,
  frozen_waffles: 1.23,
  ice_cream_novelties: 3.0,
  avocados: 6.5,
  bell_peppers: 6.5,
  cucumbers: 8.0,
  lemons_limes: 4.0,
  lettuce_head: 16.0,
  celery: 16.0,
  cauliflower: 24.0,
  cantaloupe_melon: 48.0,
  eggs_large: 2.0
};

/**
 * Common AI-generated slug variations mapped to canonical Price Book slugs.
 */
export const CANONICAL_ALIASES: Record<string, string> = {
  milk: "milk_whole",
  whole_milk: "milk_whole",
  oat_milk: "almond_milk",
  soy_milk: "almond_milk",
  plant_milk: "almond_milk",
  eggs: "eggs_large",
  large_eggs: "eggs_large",
  butter: "butter_salted",
  salted_butter: "butter_salted",
  unsalted_butter: "butter_salted",
  cheese: "cheddar_cheese_block",
  cheddar_cheese: "cheddar_cheese_block",
  shredded_cheese: "cheddar_cheese_block",
  block_cheese: "cheddar_cheese_block",
  cheese_block: "cheddar_cheese_block",
  mozzarella: "mozzarella_shredded",
  mozzarella_cheese: "mozzarella_shredded",
  sliced_cheese: "cheese_slices",
  american_cheese: "cheese_slices",
  yogurt: "greek_yogurt",
  biscuits: "refrigerated_dough",
  crescent_rolls: "refrigerated_dough",
  pie_crust: "refrigerated_dough",
  whipped_cream: "whipped_topping",
  heavy_cream: "whipped_topping",
  chicken_breast: "chicken_breast_boneless",
  chicken_breasts: "chicken_breast_boneless",
  boneless_chicken_breast: "chicken_breast_boneless",
  chicken: "chicken_breast_boneless",
  chicken_drumsticks: "chicken_wings",
  drumsticks: "chicken_wings",
  wings: "chicken_wings",
  chicken_tenders: "chicken_nuggets",
  chicken_strips: "chicken_nuggets",
  whole_chicken: "rotisserie_chicken",
  ground_beef: "ground_beef_80_20",
  beef_ground: "ground_beef_80_20",
  hamburger: "ground_beef_80_20",
  beef_patties: "ground_beef_80_20",
  steak: "beef_steak",
  sirloin_steak: "beef_steak",
  ribeye_steak: "beef_steak",
  ribeye: "beef_steak",
  roast: "beef_roast",
  chuck_roast: "beef_roast",
  pot_roast: "beef_roast",
  beef: "beef_roast",
  pork_tenderloin: "pork_loin",
  pork_ribs: "pork_loin",
  pork_roast: "pork_loin",
  pork: "pork_loin",
  ham: "ham_sliced",
  spiral_ham: "ham_sliced",
  deli_ham: "ham_sliced",
  sausage: "sausage_links",
  brats: "sausage_links",
  bratwurst: "sausage_links",
  franks: "hot_dogs",
  beef_franks: "hot_dogs",
  turkey_deli: "deli_turkey",
  lunch_meat: "deli_turkey",
  deli_meat: "deli_turkey",
  salmon: "salmon_fillet",
  fish: "salmon_fillet",
  fish_fillets: "salmon_fillet",
  shrimp: "shrimp_frozen",
  potatoes: "potatoes_russet",
  onions: "onions_yellow",
  tomatoes: "tomatoes_roma",
  broccoli: "broccoli_crowns",
  spinach: "baby_spinach",
  salad_mix: "baby_spinach",
  spring_mix: "baby_spinach",
  lettuce: "lettuce_head",
  romaine_lettuce: "lettuce_head",
  iceberg_lettuce: "lettuce_head",
  salad: "salad_kit",
  chopped_salad: "salad_kit",
  carrots: "carrots_baby",
  peppers: "bell_peppers",
  berries: "berries_mixed",
  raspberries: "berries_mixed",
  blackberries: "berries_mixed",
  melon: "cantaloupe_melon",
  watermelon: "cantaloupe_melon",
  cantaloupe: "cantaloupe_melon",
  lemons: "lemons_limes",
  limes: "lemons_limes",
  bread: "bread_sandwich",
  white_bread: "bread_sandwich",
  wheat_bread: "bread_sandwich",
  buns: "buns_rolls",
  hamburger_buns: "buns_rolls",
  hot_dog_buns: "buns_rolls",
  dinner_rolls: "buns_rolls",
  rolls: "buns_rolls",
  bagels: "bagels_muffins",
  english_muffins: "bagels_muffins",
  muffins: "bagels_muffins",
  tortillas: "tortillas_flour",
  pasta: "pasta_dry",
  spaghetti: "pasta_dry",
  noodles: "pasta_dry",
  marinara: "pasta_sauce",
  marinara_sauce: "pasta_sauce",
  spaghetti_sauce: "pasta_sauce",
  rice: "rice_white",
  brown_rice: "rice_white",
  jasmine_rice: "rice_white",
  oats: "oats_rolled",
  oatmeal: "oats_rolled",
  cereal: "cereal_breakfast",
  flour: "flour_all_purpose",
  sugar: "sugar_granulated",
  white_sugar: "sugar_granulated",
  brown_sugar: "sugar_granulated",
  olive_oil: "olive_oil_extra_virgin",
  vegetable_oil: "cooking_oil",
  canola_oil: "cooking_oil",
  oil: "cooking_oil",
  soup: "canned_soup",
  chili: "canned_chili",
  broth: "broth_stock",
  chicken_broth: "broth_stock",
  beef_broth: "broth_stock",
  stock: "broth_stock",
  beans: "black_beans_canned",
  canned_beans: "black_beans_canned",
  black_beans: "black_beans_canned",
  pinto_beans: "black_beans_canned",
  tuna: "canned_tuna",
  diced_tomatoes: "canned_tomatoes",
  crushed_tomatoes: "canned_tomatoes",
  tomato_sauce: "canned_tomatoes",
  mayo: "mayonnaise",
  syrup: "pancake_syrup",
  maple_syrup: "pancake_syrup",
  jam: "jam_jelly",
  jelly: "jam_jelly",
  preserves: "jam_jelly",
  dressing: "salad_dressing",
  ranch_dressing: "salad_dressing",
  barbecue_sauce: "bbq_sauce",
  hot_sauce: "bbq_sauce",
  pancake_mix: "baking_mix",
  cake_mix: "baking_mix",
  brownie_mix: "baking_mix",
  coffee: "coffee_ground",
  k_cups: "coffee_pods",
  kcups: "coffee_pods",
  single_serve_coffee: "coffee_pods",
  juice: "apple_juice",
  fruit_juice: "apple_juice",
  cranberry_juice: "apple_juice",
  soda: "soda_12pk",
  soft_drinks: "soda_12pk",
  cola: "soda_12pk",
  seltzer: "sparkling_water",
  sparkling_seltzer: "sparkling_water",
  water: "bottled_water",
  tea: "iced_tea",
  lemonade: "iced_tea",
  gatorade: "sports_drinks",
  sports_drink: "sports_drinks",
  chips: "potato_chips",
  snacks: "potato_chips",
  pretzels: "potato_chips",
  nuts: "peanuts_nuts",
  peanuts: "peanuts_nuts",
  almonds: "peanuts_nuts",
  mixed_nuts: "peanuts_nuts",
  trail_mix: "peanuts_nuts",
  candy: "candy_chocolate",
  chocolate: "candy_chocolate",
  pizza: "frozen_pizza",
  frozen_dinners: "frozen_meals",
  frozen_entrees: "frozen_meals",
  frozen_meal: "frozen_meals",
  french_fries: "frozen_fries_tots",
  fries: "frozen_fries_tots",
  tater_tots: "frozen_fries_tots",
  hash_browns: "frozen_fries_tots",
  waffles: "frozen_waffles",
  frozen_pancakes: "frozen_waffles",
  garlic_bread: "garlic_bread_frozen",
  texas_toast: "garlic_bread_frozen",
  ice_cream_bars: "ice_cream_novelties",
  popsicles: "ice_cream_novelties",
  frozen_novelties: "ice_cream_novelties",
  frozen_berries: "frozen_fruit",
  frozen_veggies: "frozen_vegetables",
  frozen_broccoli: "frozen_vegetables",
  paper_towel: "paper_towels",
  bath_tissue: "toilet_paper",
  tissue: "toilet_paper",
  kleenex: "facial_tissue",
  tissues: "facial_tissue",
  detergent: "laundry_detergent",
  laundry: "laundry_detergent",
  dishwashing_liquid: "dish_soap",
  dishwasher_pods: "dish_soap",
  garbage_bags: "trash_bags",
  dog_food: "pet_food_dry",
  cat_food: "pet_food_dry",
  pet_food: "pet_food_dry"
};

/**
 * Lightweight keyword matcher mapping free-text grocery item titles to canonical Price Book slugs.
 * Ordered specifically so compound foods (e.g., peanut butter, almond milk, mac & cheese,
 * frozen broccoli, apple juice) match before broader base ingredients.
 */
const CANONICAL_RULES: Array<{ slug: string; category: string; pattern: RegExp }> = [
  // Compound dairy / pantry / frozen items that must precede broad ingredients
  { slug: "mac_and_cheese", category: "Bakery & Pantry", pattern: /\bmac(aroni)?\s*(&|and|'?n'?)\s*cheese\b/i },
  { slug: "pasta_sauce", category: "Bakery & Pantry", pattern: /\b(marinara|pasta\s+sauce|spaghetti\s+sauce|alfredo\s+sauce|pizza\s+sauce)\b/i },
  { slug: "pasta_rice_sides", category: "Bakery & Pantry", pattern: /\b(knorr|rice-?a-?roni|pasta\s+roni|pasta\s+sides?|rice\s+sides?|sidekicks)\b/i },
  { slug: "boxed_dinner_helper", category: "Bakery & Pantry", pattern: /\b(hamburger\s+helper|tuna\s+helper|chicken\s+helper|velveeta\s+skillets?|skillet\s+dinner)\b/i },
  { slug: "garlic_bread_frozen", category: "Frozen & Household", pattern: /\b(garlic\s+bread|texas\s+toast|cheese\s+bread|garlic\s+knots?|breadsticks?)\b/i },
  { slug: "peanut_butter", category: "Bakery & Pantry", pattern: /\b(peanut|almond|cashew|sunflower)\s+butter\b/i },
  { slug: "almond_milk", category: "Dairy & Eggs", pattern: /\b(almond|oat|soy|coconut|plant)\s*milk\b|\b(planet\s+oat|oatly|almond\s+breeze|silk\s+(?:almond|oat|soy|coconut))\b/i },
  { slug: "coffee_creamer", category: "Dairy & Eggs", pattern: /\b(coffee\s+creamer|coffee\s*-?\s*mate|international\s+delight|nutpods|\bcreamer\b)\b/i },
  { slug: "coffee_pods", category: "Beverages & Snacks", pattern: /\b(k-?cups?|coffee\s+pods?|single[- ]serve\s+coffee|keurig\s+pods?)\b/i },
  { slug: "half_and_half", category: "Dairy & Eggs", pattern: /\bhalf\s*(&|and)\s*half\b/i },
  { slug: "whipped_topping", category: "Dairy & Eggs", pattern: /\b(cool\s+whip|whipped\s+topping|whipped\s+cream|heavy\s+whipping\s+cream|heavy\s+cream|reddi-?wip)\b/i },
  { slug: "ice_cream_novelties", category: "Frozen & Household", pattern: /\b(ice\s+cream\s+(?:bars?|sandwiches?|cones?|cups?)|drumstick|popsicles?|fudge\s+bars?|fruit\s+bars?|frozen\s+novelties|mini\s+swirls?|klondike|outshine|bomb\s+pop|haagen-?dazs\s+bars?)\b/i },
  { slug: "ice_cream", category: "Dairy & Eggs", pattern: /\b(ice\s+cream|gelato|sorbet|sherbet|frozen\s+dairy\s+dessert|blue\s+bunny|haagen-?dazs|ben\s*&\s*jerry|breyers|edy'?s|dreyer'?s|kemps\s+ice\s+cream|tillamook\s+ice\s+cream)\b/i },
  { slug: "cottage_cheese", category: "Dairy & Eggs", pattern: /\bcottage\s+cheese\b/i },
  { slug: "cream_cheese", category: "Dairy & Eggs", pattern: /\bcream\s+cheese\b|\bphiladelphia\s+(?:spread|original|brick)\b/i },
  { slug: "string_cheese", category: "Dairy & Eggs", pattern: /\b(string\s+cheese|cheese\s+sticks?|cheese\s+heads?|babybel|frigo\s+cheese)\b/i },
  { slug: "cheese_slices", category: "Dairy & Eggs", pattern: /\b(sliced\s+cheese|cheese\s+slices?|american\s+singles?|kraft\s+singles?|deli\s+slices?\s+cheese|sargento\s+(?:slices?|ultra\s+thin))\b/i },
  { slug: "mozzarella_shredded", category: "Dairy & Eggs", pattern: /\bmozzarella\b/i },
  { slug: "cheddar_cheese_block", category: "Dairy & Eggs", pattern: /\b(cheddar|colby|monterey\s+jack|pepper\s+jack|swiss\s+cheese|provolone|gouda|mexican\s+(?:style\s+)?blend\s+cheese|shredded\s+cheese|chunk\s+cheese|cheese\s+block|block\s+cheese|natural\s+cheese|crystal\s+farms\s+cheese)\b/i },
  { slug: "sour_cream", category: "Dairy & Eggs", pattern: /\bsour\s+cream\b|\b(french\s+onion|ranch)\s+dip\b/i },
  { slug: "greek_yogurt", category: "Dairy & Eggs", pattern: /\b(greek\s+)?yogurt\b|\b(chobani|oikos|fage|yoplait|dannon|light\s*\+\s*fit|two\s+good|activia|danimal)\b/i },
  { slug: "refrigerated_dough", category: "Dairy & Eggs", pattern: /\b(pillsbury|crescent\s+rolls?|cinnamon\s+rolls?|pie\s+crusts?|cookie\s+dough|grands!?\s+biscuits?|refrigerated\s+(?:biscuits?|dough))\b/i },
  { slug: "hummus", category: "Dairy & Eggs", pattern: /\b(hummus|sabra)\b/i },
  { slug: "milk_whole", category: "Dairy & Eggs", pattern: /\b(whole|2%|1%|skim|vitamin\s*d|chocolate|lactaid|fairlife|organic)?\s*milk\b(?!.*chocolate|.*bar|.*duds|.*shake)/i },
  { slug: "eggs_large", category: "Dairy & Eggs", pattern: /\b(large|extra\s+large|jumbo|grade\s*a|cage\s*free|pasture\s+raised|brown|white)?\s*eggs?\b(?!.*noodles|.*roll|.*salad|.*plant|.*bite)/i },
  { slug: "butter_salted", category: "Dairy & Eggs", pattern: /\b(salted|unsalted|sweet\s+cream|irish|whipped)?\s*butter\b(?!.*finger|.*scotch|.*nut|.*lettuce|.*milk|.*cookie)|\b(margarine|country\s+crock|kerrygold|land\s+o\s+lakes)\b/i },

  // Meat & Seafood (specific cuts first)
  { slug: "chicken_nuggets", category: "Meat & Poultry", pattern: /\b(chicken\s+(?:nuggets?|tenders?|strips?|patties|bites?|fries|wings?\s+boneless)|popcorn\s+chicken|just\s+bare.*(?:bites|strips|tenders|fillets)|tyson.*(?:nuggets|tenders|strips|patties))\b/i },
  { slug: "chicken_wings", category: "Meat & Poultry", pattern: /\b(chicken\s+(?:wings?|drumsticks?|legs?)|drumsticks?|party\s+wings?|buffalo\s+wings?)\b/i },
  { slug: "rotisserie_chicken", category: "Meat & Poultry", pattern: /\b(rotisserie\s+chicken|whole\s+(?:chicken|fryer|roasting\s+chicken))\b/i },
  { slug: "chicken_breast_boneless", category: "Meat & Poultry", pattern: /\b(chicken\s+breasts?|chicken\s+tenderloins?|just\s+bare\s+chicken)\b/i },
  { slug: "chicken_thighs", category: "Meat & Poultry", pattern: /\bchicken\s+thighs?\b/i },
  { slug: "deli_turkey", category: "Meat & Poultry", pattern: /\b((?:deli|sliced|oven\s+roasted|smoked)\s+turkey|lunch\s*meat|deli\s+meat|oscar\s+mayer\s+(?:deli|turkey|ham|bologna)|hillshire\s+farm\s+(?:ultra|deli|turkey|ham))\b/i },
  { slug: "ground_turkey", category: "Meat & Poultry", pattern: /\bground\s+turkey\b|\bturkey\s+burgers?\b/i },
  { slug: "ground_beef_80_20", category: "Meat & Poultry", pattern: /\b(ground\s+(?:beef|chuck|sirloin|round)|burger\s+patties|beef\s+patties|hamburger\s+meat|(?:73|80|85|90|93)%\s*lean\s*(?:ground\s*)?beef?)\b/i },
  { slug: "beef_steak", category: "Meat & Poultry", pattern: /\b(ribeye|sirloin|new\s+york\s+strip|ny\s+strip|t-?bone|filet\s+mignon|flank\s+steak|skirt\s+steak|porterhouse|beef\s+steak|strip\s+steak|steaks?)\b/i },
  { slug: "beef_roast", category: "Meat & Poultry", pattern: /\b(chuck\s+roast|rump\s+roast|pot\s+roast|bottom\s+round|eye\s+of\s+round|beef\s+brisket|brisket|beef\s+roast|tri-?tip|stew\s+meat)\b/i },
  { slug: "pork_chops", category: "Meat & Poultry", pattern: /\bpork\s+chops?\b/i },
  { slug: "pork_loin", category: "Meat & Poultry", pattern: /\b(pork\s+(?:loin|tenderloin|shoulder|butt|roast|ribs?)|baby\s+back\s+ribs?|spare\s+ribs?|st\.?\s*louis\s+ribs?)\b/i },
  { slug: "bacon", category: "Meat & Poultry", pattern: /\bbacon\b/i },
  { slug: "hot_dogs", category: "Meat & Poultry", pattern: /\b(hot\s+dogs?|beef\s+franks?|wieners?|ball\s+park\s+franks?|nathan'?s\s+franks?|hebrew\s+national)\b/i },
  { slug: "sausage_links", category: "Meat & Poultry", pattern: /\b(sausage|bratwurst|\bbrats\b|kielbasa|chorizo|johnsonville|jimmy\s+dean|eckrich|smoked\s+links?)\b/i },
  { slug: "ham_sliced", category: "Meat & Poultry", pattern: /\b(spiral\s+ham|boneless\s+ham|ham\s+steak|diced\s+ham|cubed\s+ham|cooked\s+ham|smoked\s+ham|\bham\b)\b/i },
  { slug: "salmon_fillet", category: "Meat & Poultry", pattern: /\b(salmon|tilapia|cod\s+fillets?|fish\s+fillets?|mahi\s+mahi|halibut|catfish|pollock)\b/i },
  { slug: "shrimp_frozen", category: "Meat & Poultry", pattern: /\b(shrimp|prawns?)\b/i },

  // Frozen items (before fresh produce / bakery so frozen variants match accurately)
  { slug: "frozen_pizza", category: "Frozen & Household", pattern: /\b((?:frozen\s+)?pizza|digiorno|red\s+baron|tombstone|jack'?s\s+(?:original|pizza)|totino'?s|freschetta|screamin'?\s+sicilian|california\s+pizza\s+kitchen|motor\s+city\s+pizza)\b/i },
  { slug: "frozen_waffles", category: "Frozen & Household", pattern: /\b(eggo|frozen\s+(?:waffles?|pancakes?|french\s+toast)|waffles?)\b/i },
  { slug: "frozen_fries_tots", category: "Frozen & Household", pattern: /\b(french\s+fries|tater\s+tots?|hash\s+browns?|crispy\s+crowns?|ore-?ida|alexia\s+(?:fries|potatoes)|frozen\s+potatoes?)\b/i },
  { slug: "frozen_fruit", category: "Frozen & Household", pattern: /\b(frozen\s+(?:fruit|berries|strawberries|blueberries|mangoes|peaches|cherries|pineapple)|dole\s+frozen|wyman'?s)\b/i },
  { slug: "frozen_vegetables", category: "Frozen & Household", pattern: /\b(frozen\s+(?:vegetables?|veggies|broccoli|peas|corn|green\s+beans|spinach|edamame|mixed)|birds\s+eye|green\s+giant\s+(?:steamers|frozen|boxed|simply)|steamfresh)\b/i },
  { slug: "frozen_meals", category: "Frozen & Household", pattern: /\b(marie\s+callender'?s|stouffer'?s|lean\s+cuisine|healthy\s+choice|banquet|hungry-?man|amy'?s\s+(?:meal|bowl|burrito|enchilada)|devour|evol|hot\s+pockets?|pizza\s+rolls?|bagel\s+bites|frozen\s+(?:meals?|dinners?|entrees?|bowls?|burritos?|lasagna))\b/i },

  // Juices before fresh fruit
  { slug: "apple_juice", category: "Beverages & Snacks", pattern: /\b(apple\s+juice|cranberry\s+juice|grape\s+juice|pineapple\s+juice|fruit\s+punch|ocean\s+spray|mott'?s.*juice|juicy\s+juice|\bv8\b|welch'?s.*juice|apple\s+cider)\b/i },
  { slug: "orange_juice", category: "Beverages & Snacks", pattern: /\b(orange\s+juice|tropicana|simply\s+orange|minute\s+maid\s+orange|florida'?s\s+natural)\b/i },

  // Produce
  { slug: "salad_kit", category: "Produce", pattern: /\b(salad\s+kits?|chopped\s+salad|caesar\s+salad|dole\s+salad|taylor\s+farms|fresh\s+express)\b/i },
  { slug: "baby_spinach", category: "Produce", pattern: /\b(baby\s+spinach|spinach|spring\s+mix|salad\s+mix|arugula|kale)\b(?!.*dip|.*artichoke|.*frozen)/i },
  { slug: "lettuce_head", category: "Produce", pattern: /\b(iceberg\s+lettuce|romaine(?:\s+hearts?)?|green\s+leaf\s+lettuce|red\s+leaf\s+lettuce|butter\s+lettuce|\blettuce\b)\b/i },
  { slug: "sweet_potatoes", category: "Produce", pattern: /\b(sweet\s+potatoes?|yams?)\b/i },
  { slug: "potatoes_russet", category: "Produce", pattern: /\b(russet|yukon|gold|red|idaho|fingerling|baby)?\s*potatoes?\b(?!.*chips|.*salad|.*fries|.*mashed)/i },
  { slug: "bananas", category: "Produce", pattern: /\bbananas?\b(?!.*bread|.*chips|.*pudding|.*cream)/i },
  { slug: "apples", category: "Produce", pattern: /\b(gala|fuji|honeycrisp|granny\s+smith|pink\s+lady|red\s+delicious|cosmic\s+crisp|envy)?\s*apples?\b(?!.*juice|.*sauce|.*cider|.*pie|.*cinnamon|.*butter|.*chips)/i },
  { slug: "oranges", category: "Produce", pattern: /\b((?:navel|valencia|mandarin|cara\s+cara|blood)?\s*oranges?(?!.*juice|.*soda|.*chicken)|clementines?|mandarins?|tangerines?|cuties|halos)\b/i },
  { slug: "strawberries", category: "Produce", pattern: /\bstrawberr(y|ies)\b(?!.*jam|.*jelly|.*preserves|.*yogurt|.*ice\s+cream|.*milk|.*shortcake)/i },
  { slug: "blueberries", category: "Produce", pattern: /\bblueberr(y|ies)\b(?!.*muffin|.*yogurt|.*jam|.*waffle|.*pancake)/i },
  { slug: "berries_mixed", category: "Produce", pattern: /\b(raspberr(?:y|ies)|blackberr(?:y|ies)|mixed\s+berries|cranberries)\b(?!.*juice|.*sauce|.*jam)/i },
  { slug: "grapes", category: "Produce", pattern: /\bgrapes?\b(?!.*jelly|.*jam|.*juice|.*soda|.*tomatoes|.*fruit)/i },
  { slug: "cantaloupe_melon", category: "Produce", pattern: /\b(cantaloupe|watermelon|honeydew|melons?)\b/i },
  { slug: "avocados", category: "Produce", pattern: /\bavocados?\b(?!.*oil)/i },
  { slug: "onions_yellow", category: "Produce", pattern: /\b(yellow|white|sweet|vidalia|red|green)?\s*onions?\b(?!.*rings|.*dip|.*soup|.*powder|.*chips)/i },
  { slug: "canned_tomatoes", category: "Bakery & Pantry", pattern: /\b((?:crushed|diced|stewed|whole\s+peeled|fire\s+roasted|petite\s+diced)\s+tomatoes|tomato\s+paste|tomato\s+sauce|ro-?tel|hunt'?s.*tomato|muir\s+glen)\b/i },
  { slug: "tomatoes_roma", category: "Produce", pattern: /\b(roma|vine|beefsteak|cherry|grape|heirloom)?\s*tomatoes?\b(?!.*paste|.*sauce|.*soup|.*ketchup|.*diced|.*crushed|.*canned)/i },
  { slug: "broccoli_crowns", category: "Produce", pattern: /\bbroccoli\b(?!.*frozen|.*cheddar|.*soup)/i },
  { slug: "cauliflower", category: "Produce", pattern: /\bcauliflower\b(?!.*pizza|.*crust|.*frozen)/i },
  { slug: "carrots_baby", category: "Produce", pattern: /\b(baby\s+)?carrots?\b(?!.*cake)/i },
  { slug: "bell_peppers", category: "Produce", pattern: /\b(bell\s+peppers?|sweet\s+peppers?|mini\s+peppers?|jalapeno\s+peppers?)\b/i },
  { slug: "mushrooms", category: "Produce", pattern: /\bmushrooms?\b(?!.*soup|.*sauce)/i },
  { slug: "celery", category: "Produce", pattern: /\bcelery\b/i },
  { slug: "cucumbers", category: "Produce", pattern: /\bcucumbers?\b/i },
  { slug: "lemons_limes", category: "Produce", pattern: /\b(lemons?(?!.*ade|.*juice|.*pepper|.*cake|.*bar)|limes?(?!.*ade|.*juice|.*chips|.*soda))\b/i },

  // Bakery, Canned & Pantry
  { slug: "buns_rolls", category: "Bakery & Pantry", pattern: /\b(hamburger\s+buns?|hot\s+dog\s+buns?|brioche\s+buns?|dinner\s+rolls?|king'?s\s+hawaiian|sweet\s+rolls?|sub\s+rolls?|hoagie\s+rolls?|slider\s+buns?|ball\s+park\s+buns?)\b/i },
  { slug: "bagels_muffins", category: "Bakery & Pantry", pattern: /\b(bagels?|english\s+muffins?|thomas'?\s+(?:bagels?|english)|lender'?s|mini\s+muffins?|little\s+bites)\b/i },
  { slug: "bread_sandwich", category: "Bakery & Pantry", pattern: /\b((?:sandwich|white|wheat|whole\s+grain|sourdough|honey\s+wheat|multigrain|rye|italian|french)?\s*bread|sara\s+lee\s+bread|nature'?s\s+own|dave'?s\s+killer|wonder\s+bread|arnold\s+bread|oroweat)\b/i },
  { slug: "tortilla_chips", category: "Beverages & Snacks", pattern: /\b(tortilla\s+chips|tostitos|doritos|takis|santitas|on\s+the\s+border|fritos)\b/i },
  { slug: "tortillas_flour", category: "Bakery & Pantry", pattern: /\b(tortillas?(?!.*chips)|taco\s+shells?|burrito\s+wraps?|mission\s+(?:flour|corn|soft)|old\s+el\s+paso\s+(?:shells?|tortillas?))\b/i },
  { slug: "canned_chili", category: "Bakery & Pantry", pattern: /\b(hormel\s+chili|wolf\s+brand\s+chili|bush'?s\s+chili|canned\s+chili|\bchili\b(?!.*powder|.*sauce|.*peppers?|.*lime|.*flakes?))\b/i },
  { slug: "canned_soup", category: "Bakery & Pantry", pattern: /\b(soup|campbell'?s|progresso|chunky\s+soup|ramen\s+noodles?|cup\s+noodles?)\b/i },
  { slug: "broth_stock", category: "Bakery & Pantry", pattern: /\b(broth|cooking\s+stock|bone\s+broth|swanson|college\s+inn|better\s+than\s+bouillon)\b/i },
  { slug: "black_beans_canned", category: "Bakery & Pantry", pattern: /\b((?:black|pinto|kidney|garbanzo|chickpea|cannellini|great\s+northern|navy|baked|refried|chili)\s+beans?|bush'?s.*beans?)\b/i },
  { slug: "canned_vegetables", category: "Bakery & Pantry", pattern: /\b(canned\s+(?:corn|green\s+beans|peas|carrots|mixed\s+vegetables|beets|pumpkin)|del\s+monte\s+(?:corn|green\s+beans|peas|vegetables)|libby'?s\s+(?:corn|green\s+beans|peas|pumpkin)|green\s+giant\s+can)\b/i },
  { slug: "canned_tuna", category: "Bakery & Pantry", pattern: /\b((?:chunk\s+light|albacore|solid\s+white)?\s*tuna|starkist|bumble\s+bee|chicken\s+of\s+the\s+sea|canned\s+chicken)\b/i },
  { slug: "pasta_dry", category: "Bakery & Pantry", pattern: /\b(spaghetti|penne|rotini|rigatoni|fusilli|linguine|fettuccine|elbow\s+macaroni|lasagna\s+noodles?|egg\s+noodles?|barilla|ronzoni|de\s+cecco|\bpasta\b)\b/i },
  { slug: "rice_white", category: "Bakery & Pantry", pattern: /\b((?:white|jasmine|basmati|long\s+grain|brown|instant|minute|ben'?s\s+original)\s+rice|\brice\b(?!.*krispies|.*cakes?|.*vinegar|.*pudding|.*sides?))\b/i },
  { slug: "oats_rolled", category: "Bakery & Pantry", pattern: /\b(rolled\s+oats|old\s+fashioned\s+oats|quick\s+oats|steel\s+cut\s+oats|oatmeal|quaker\s+oats?)\b/i },
  { slug: "cereal_breakfast", category: "Bakery & Pantry", pattern: /\b(cereal|cheerios|frosted\s+flakes|corn\s+flakes|honey\s+bunches|raisin\s+bran|mini\s+wheats|lucky\s+charms|cinnamon\s+toast\s+crunch|froot\s+loops|rice\s+krispies(?!.*treats)|special\s+k|chex(?!.*mix)|life\s+cereal|cap'?n\s+crunch|general\s+mills|kellogg'?s\s+cereal|granola(?!.*bars?))\b/i },
  { slug: "baking_mix", category: "Bakery & Pantry", pattern: /\b(pancake\s+mix|waffle\s+mix|cake\s+mix|brownie\s+mix|muffin\s+mix|biscuit\s+mix|bisquick|krusteaz|betty\s+crocker.*mix|duncan\s+hines)\b/i },
  { slug: "flour_all_purpose", category: "Bakery & Pantry", pattern: /\b((?:all[- ]purpose|unbleached|bread|wheat|pastry)?\s*flour|gold\s+medal\s+flour|king\s+arthur\s+flour)\b/i },
  { slug: "sugar_granulated", category: "Bakery & Pantry", pattern: /\b((?:granulated|white|brown|powdered|pure\s+cane)\s+sugar|domino\s+sugar|c&h\s+sugar)\b/i },
  { slug: "chocolate_chips", category: "Bakery & Pantry", pattern: /\b(chocolate\s+chips?|baking\s+morsels?|toll\s+house|semi-?sweet\s+morsels?)\b/i },
  { slug: "jam_jelly", category: "Bakery & Pantry", pattern: /\b(smucker'?s|welch'?s.*(?:jam|jelly|spread)|fruit\s+spread|preserves|marmalade|\bjam\b|\bjelly\b)\b/i },
  { slug: "pancake_syrup", category: "Bakery & Pantry", pattern: /\b(maple\s+syrup|pancake\s+syrup|waffle\s+syrup|log\s+cabin|pearl\s+milling|mrs\.?\s*butterworth|\bsyrup\b)\b/i },
  { slug: "olive_oil_extra_virgin", category: "Bakery & Pantry", pattern: /\b(olive\s+oil|avocado\s+oil|bertolli\s+oil|pompeian|filippo\s+berio)\b/i },
  { slug: "cooking_oil", category: "Bakery & Pantry", pattern: /\b(vegetable\s+oil|canola\s+oil|corn\s+oil|cooking\s+oil|cooking\s+spray|pam\s+cooking|crisco|wesson)\b/i },
  { slug: "ketchup", category: "Bakery & Pantry", pattern: /\bketchup\b/i },
  { slug: "mayonnaise", category: "Bakery & Pantry", pattern: /\b(mayo(?:nnaise)?|hellmann'?s|best\s+foods\s+mayo|miracle\s+whip|duke'?s\s+mayo)\b/i },
  { slug: "salad_dressing", category: "Bakery & Pantry", pattern: /\b(salad\s+dressing|ranch\s+dressing|italian\s+dressing|vinaigrette|hidden\s+valley|wish-?bone|kraft\s+dressing|ken'?s\s+(?:steak\s+house|dressing)|newman'?s\s+own\s+dressing)\b/i },
  { slug: "salsa", category: "Bakery & Pantry", pattern: /\b(salsa|picante\s+sauce|pace\s+picante|mateo'?s|herdez)\b/i },
  { slug: "bbq_sauce", category: "Bakery & Pantry", pattern: /\b(bbq\s+sauce|barbecue\s+sauce|sweet\s+baby\s+ray'?s|stubb'?s|hot\s+sauce|frank'?s\s+redhot|worcestershire|teriyaki\s+sauce|soy\s+sauce|steak\s+sauce|a\.?1\.?\s+sauce)\b/i },

  // Beverages & Snacks
  { slug: "coffee_ground", category: "Beverages & Snacks", pattern: /\b((?:ground|roast|whole\s+bean|instant)?\s*coffee|folgers|maxwell\s+house|starbucks|dunkin'?\s+coffee|peet'?s|lavazza|cafe\s+bustelo|green\s+mountain|mccafe)\b/i },
  { slug: "iced_tea", category: "Beverages & Snacks", pattern: /\b(iced\s+tea|sweet\s+tea|lemonade|gold\s+peak|pure\s+leaf|arizona\s+tea|lipton\s+tea|snapple|milo'?s|simply\s+lemonade)\b/i },
  { slug: "sports_drinks", category: "Beverages & Snacks", pattern: /\b(gatorade|powerade|bodyarmor|prime\s+hydration|electrolyte\s+drink|sports\s+drinks?|propel)\b/i },
  { slug: "bottled_water", category: "Beverages & Snacks", pattern: /\b(bottled\s+water|spring\s+water|purified\s+water|drinking\s+water|aquafina|dasani|pure\s+life|deer\s+park|poland\s+spring|ice\s+mountain|fiji\s+water|smartwater|essentia)\b/i },
  { slug: "sparkling_water", category: "Beverages & Snacks", pattern: /\b(sparkling\s+water|seltzer|la\s*croix|bubly|waterloo|polar\s+seltzer|spindrift|perrier|san\s+pellegrino|topo\s+chico)\b/i },
  { slug: "soda_12pk", category: "Beverages & Snacks", pattern: /\b(coca-?cola|coke|pepsi|sprite|dr\.?\s+pepper|mountain\s+dew|mtn\s+dew|7-?up|root\s+beer|a&w|canada\s+dry|schweppes|sunkist|fanta|starry|ginger\s+ale|\bsoda\b|soft\s+drinks?)\b/i },
  { slug: "potato_chips", category: "Beverages & Snacks", pattern: /\b(potato\s+chips|lay'?s|ruffles|kettle\s+brand|cape\s+cod|pringles|cheetos|funyuns|sun\s+chips|popcorners|frito-?lay|pretzels?|snyder'?s|rold\s+gold|chex\s+mix)\b/i },
  { slug: "crackers", category: "Beverages & Snacks", pattern: /\b(crackers?|ritz|cheez-?it|goldfish|triscuit|wheat\s+thins|club\s+crackers|town\s+house|saltines|nabisco\s+crackers)\b/i },
  { slug: "cookies", category: "Beverages & Snacks", pattern: /\b(cookies?|oreo|chips\s+ahoy|nutter\s+butter|keebler|tate'?s|famous\s+amos|graham\s+crackers?|belvita)\b/i },
  { slug: "granola_bars", category: "Beverages & Snacks", pattern: /\b(granola\s+bars?|protein\s+bars?|cereal\s+bars?|nutri-?grain|nature\s+valley|kind\s+bars?|clif\s+bar|rxbar|fiber\s+one|quaker\s+chewy|rice\s+krispies\s+treats?|pop-?tarts?)\b/i },
  { slug: "popcorn", category: "Beverages & Snacks", pattern: /\b(popcorn|orville\s+redenbacher|act\s+ii|pop\s+secret|skinny\s*pop|smartfood|boomchickapop)\b/i },
  { slug: "peanuts_nuts", category: "Beverages & Snacks", pattern: /\b(peanuts?|almonds?|cashews?|walnuts?|pecans?|pistachios?|mixed\s+nuts|trail\s+mix|planters|blue\s+diamond|wonderful\s+pistachios)\b/i },
  { slug: "candy_chocolate", category: "Beverages & Snacks", pattern: /\b(candy|m&m'?s|reese'?s|hershey'?s|snickers|twix|kit\s+kat|skittles|starburst|gummy|lindt|ghirardelli|russell\s+stover|chocolate\s+(?:bars?|bag|bites|candy))\b/i },

  // Household & Pet
  { slug: "paper_towels", category: "Frozen & Household", pattern: /\b(paper\s+towels?|bounty|brawny|viva\s+towels?|sparkle\s+towels?)\b/i },
  { slug: "toilet_paper", category: "Frozen & Household", pattern: /\b(toilet\s+paper|bath\s+tissue|charmin|cottonelle|angel\s+soft|quilted\s+northern|scott\s+(?:bath|tissue|1000|comfort))\b/i },
  { slug: "facial_tissue", category: "Frozen & Household", pattern: /\b(facial\s+tissue|kleenex|puffs\s+(?:tissue|plus|ultra))\b/i },
  { slug: "laundry_detergent", category: "Frozen & Household", pattern: /\b(laundry\s+(?:detergent|pacs?|pods?)|\btide\b|\bgain\b|\bpersil\b|arm\s*&\s*hammer\s+laundry|all\s+free\s+clear|fabric\s+softener|dryer\s+sheets?|bounce|downy)\b/i },
  { slug: "dish_soap", category: "Frozen & Household", pattern: /\b(dish\s+soap|dishwashing|dishwasher|\bdawn\b|palmolive|cascade|finish\s+(?:quantum|powerball|tabs?|pods?))\b/i },
  { slug: "trash_bags", category: "Frozen & Household", pattern: /\b(trash\s+bags?|garbage\s+bags?|glad\s+(?:forceflex|trash|kitchen\s+bags?)|hefty\s+(?:trash|ultra|strong\s+bags?))\b/i },
  { slug: "cat_litter", category: "Frozen & Household", pattern: /\b(cat\s+litter|tidy\s+cats?|fresh\s+step|scoop\s+away|arm\s*&\s*hammer\s+litter)\b/i },
  { slug: "pet_food_dry", category: "Frozen & Household", pattern: /\b(dog\s+food|cat\s+food|dog\s+treats?|cat\s+treats?|purina|pedigree|iams|blue\s+buffalo|meow\s+mix|friskies|fancy\s+feast|rachael\s+ray\s+nutrish)\b/i }
];

export const VALID_CANONICAL_SLUGS: Set<string> = new Set(CANONICAL_RULES.map((r) => r.slug));

const CATEGORY_BY_SLUG: Record<string, string> = Object.fromEntries(
  CANONICAL_RULES.map((r) => [r.slug, r.category])
);

export function matchCanonicalItem(title: string): { canonical_item: string; category: string } | null {
  if (!title) return null;
  for (const rule of CANONICAL_RULES) {
    if (rule.pattern.test(title)) {
      return { canonical_item: rule.slug, category: rule.category };
    }
  }
  return null;
}

/**
 * Validates and resolves an AI-suggested or saved canonical slug against known Price Book slugs,
 * falling back to aliases and keyword matching so AI-invented slugs never cause false "No Baseline".
 */
export function resolveCanonicalItem(
  candidateSlug: string | null | undefined,
  title: string,
  baselinesBySlug?: Record<string, BaselineItem>
): { canonical_item: string; category: string } | null {
  const cleaned = candidateSlug
    ? candidateSlug
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, "_")
    : "";

  if (cleaned) {
    if (baselinesBySlug && cleaned in baselinesBySlug) {
      return {
        canonical_item: cleaned,
        category: baselinesBySlug[cleaned].category || CATEGORY_BY_SLUG[cleaned] || "Other"
      };
    }
    if (VALID_CANONICAL_SLUGS.has(cleaned)) {
      return {
        canonical_item: cleaned,
        category: CATEGORY_BY_SLUG[cleaned] || "Other"
      };
    }
    const aliased = CANONICAL_ALIASES[cleaned];
    if (aliased && (!baselinesBySlug || aliased in baselinesBySlug || VALID_CANONICAL_SLUGS.has(aliased))) {
      return {
        canonical_item: aliased,
        category: baselinesBySlug?.[aliased]?.category || CATEGORY_BY_SLUG[aliased] || "Other"
      };
    }
  }

  const fromTitle = matchCanonicalItem(title);
  if (fromTitle) return fromTitle;

  if (cleaned) {
    const fromSlugWords = matchCanonicalItem(cleaned.replace(/_/g, " "));
    if (fromSlugWords) return fromSlugWords;
  }

  return null;
}

function formatShortUnit(unit: NormalizedUnit): string {
  return unit === "fl_oz" ? "fl oz" : unit;
}

function estimateComparableUnitPrice(
  deal: ExtractedDeal,
  slug: string,
  baseItem: BaselineItem | undefined,
  targetUnit: NormalizedUnit
): { unitPrice: number; estimated: boolean; label: string | null } | null {
  const direct = convertUnitPrice(deal.unit_price, deal.normalized_unit, targetUnit);
  if (direct !== null) {
    return { unitPrice: direct, estimated: false, label: null };
  }

  // Case 1: Soda / sparkling water 12-pack where flyer text said "12 fl oz" (per can) or "144 fl oz" (total)
  if (
    (slug === "soda_12pk" || slug === "sparkling_water") &&
    targetUnit === "ct" &&
    (deal.normalized_unit === "fl_oz" || deal.normalized_unit === "oz")
  ) {
    if (deal.package_size >= 11.5 && deal.package_size <= 16.9 && deal.price >= 2.5) {
      return {
        unitPrice: roundUnitPrice(deal.price / 12),
        estimated: true,
        label: "Est. 12 ct"
      };
    }
    if (deal.package_size >= 72 && deal.package_size <= 360) {
      const estCans = Math.max(6, Math.round(deal.package_size / 12));
      return {
        unitPrice: roundUnitPrice(deal.price / estCans),
        estimated: true,
        label: `Est. ${estCans} ct`
      };
    }
  }

  // Case 2: Yogurt multipacks listed as "4 ct" or "6 ct" (~5.3 oz per cup)
  if (slug === "greek_yogurt" && deal.normalized_unit === "ct" && deal.package_size >= 2 && deal.package_size <= 12) {
    const estOz = roundUnitPrice(deal.package_size * 5.3);
    const estInTarget = convertQuantity(estOz, "oz", targetUnit);
    if (estInTarget && estInTarget > 0) {
      return {
        unitPrice: roundUnitPrice(deal.price / estInTarget),
        estimated: true,
        label: `Est. ${estOz} oz`
      };
    }
  }

  // Case 3: Missing package size (defaulted to 1 ct) for a weight/volume baseline item -> use typical_package_size
  if (
    deal.normalized_unit === "ct" &&
    deal.package_size === 1 &&
    targetUnit !== "ct" &&
    targetUnit !== "roll" &&
    baseItem?.typical_package_size &&
    baseItem.typical_package_size > 0 &&
    baseItem.typical_package_unit
  ) {
    const rawTypUnit = normalizeRawUnit(baseItem.typical_package_unit);
    if (rawTypUnit) {
      let estSize = baseItem.typical_package_size * rawTypUnit.multiplier;
      let estUnit: NormalizedUnit = rawTypUnit.unit;

      // Smart single-serve vs family-size heuristics when flyers omit size
      if (slug === "greek_yogurt" && deal.price < 2.25) {
        estSize = 5.3;
        estUnit = "oz";
      } else if (slug === "canned_soup" && deal.price < 1.5) {
        estSize = 10.5;
        estUnit = "oz";
      } else if (slug === "milk_whole" && deal.price < 2.6) {
        estSize = 64;
        estUnit = "fl_oz";
      } else if (
        (slug === "apples" || slug === "oranges" || slug === "potatoes_russet" || slug === "onions_yellow") &&
        deal.price < 2.25
      ) {
        estSize = 1;
        estUnit = "lb";
      }

      const estInTarget = convertQuantity(estSize, estUnit, targetUnit);
      if (estInTarget && estInTarget > 0) {
        return {
          unitPrice: roundUnitPrice(deal.price / estInTarget),
          estimated: true,
          label: `Est. ${estSize} ${formatShortUnit(estUnit)}`
        };
      }
    }
  }

  // Case 4: Count-baselined item priced by weight/volume (e.g., "12 oz Hamburger Buns", "$1.99/lb Avocados")
  const ozPerCount = TYPICAL_OZ_PER_COUNT[slug];
  if (ozPerCount && (targetUnit === "ct" || targetUnit === "roll")) {
    const totalOz = convertQuantity(deal.package_size, deal.normalized_unit, "oz");
    if (totalOz && totalOz > 0) {
      const estCount = Math.max(1, Math.round((totalOz / ozPerCount) * 10) / 10);
      return {
        unitPrice: roundUnitPrice(deal.price / estCount),
        estimated: true,
        label: `Est. ~${Math.round(estCount)} ct`
      };
    }
  }

  return null;
}

function buildVerdict(
  savingsPct: number,
  brandMattersForItem: boolean,
  isStoreBrand: boolean
): { verdict: DealVerdict; verdictLabel: string } {
  if (savingsPct >= 25) {
    return { verdict: "stock_up", verdictLabel: "Stock-Up Deal" };
  }
  if (savingsPct >= 10) {
    return { verdict: "good", verdictLabel: "Good Deal" };
  }
  if (savingsPct >= -5) {
    return { verdict: "fair", verdictLabel: "Everyday Price" };
  }
  return {
    verdict: "skip",
    verdictLabel: !brandMattersForItem && !isStoreBrand ? "Pricier than Store Brand" : "Skip / High"
  };
}

function buildAdRegularFallback(
  deal: ExtractedDeal,
  resolvedSlug: string | null,
  resolvedCategory: string,
  brandMattersForItem: boolean,
  filteredReason: "loyalty" | "multi_buy" | null
): ScoredDeal | null {
  if (!deal.regular_price || !Number.isFinite(deal.regular_price) || deal.regular_price <= deal.price) {
    return null;
  }
  const pkgSize = deal.package_size > 0 ? deal.package_size : 1;
  const regUnitPrice = roundUnitPrice(deal.regular_price / pkgSize);
  const savingsPct = Math.round(((deal.regular_price - deal.price) / deal.regular_price) * 1000) / 10;
  const { verdict, verdictLabel } = buildVerdict(savingsPct, true, deal.is_store_brand);

  return {
    ...deal,
    canonical_item: resolvedSlug ?? deal.canonical_item,
    category: resolvedCategory,
    verdict,
    verdict_label: verdictLabel,
    savings_pct: savingsPct,
    effective_baseline: regUnitPrice,
    baseline_unit: deal.normalized_unit,
    comparable_unit_price: deal.unit_price,
    baseline_source: "ad_regular_price",
    compared_against: "ad_regular",
    brand_matters_applied: brandMattersForItem,
    filtered_out_reason: filteredReason,
    size_estimated: false,
    estimated_package_label: null
  };
}

/**
 * Resolves the effective baseline unit price for a deal across all layers:
 * 1. User's personal brand override (when brand matters)
 * 2. User's personal store/name-brand baseline
 * 3. Shared brand-specific baseline override (e.g. Kraft, Kerrygold)
 * 4. Shared starter Price Book baseline
 * 5. Ad's own listed regular price (fallback for uncatalogued specialty items)
 */
export function scoreDeal(
  deal: ExtractedDeal,
  baselinesBySlug: Record<string, BaselineItem>,
  userOverrides: Record<string, UserBaselineOverride>,
  prefs: ScoringPreferences
): ScoredDeal {
  let filteredReason: "loyalty" | "multi_buy" | null = null;
  if (!prefs.includeLoyalty && deal.loyalty_required) {
    filteredReason = "loyalty";
  } else if (!prefs.includeMultiBuy && deal.min_qty > 1) {
    filteredReason = "multi_buy";
  }

  // Resolve canonical slug dynamically if missing or not found in Price Book
  let slug = deal.canonical_item ?? "";
  let resolvedCategory = deal.category || "Other";

  if (!slug || (!(slug in baselinesBySlug) && !(slug in userOverrides))) {
    const resolved = resolveCanonicalItem(slug, `${deal.display_name} ${deal.raw_title}`, baselinesBySlug);
    if (resolved) {
      slug = resolved.canonical_item;
      if (!resolvedCategory || resolvedCategory === "Other") {
        resolvedCategory = resolved.category;
      }
    }
  }

  // Also check custom user baseline keyed by slugified display_name
  if (!slug || (!(slug in baselinesBySlug) && !(slug in userOverrides))) {
    const customKey = slugifyItemName(deal.display_name);
    if (customKey && customKey in userOverrides) {
      slug = customKey;
    }
  }

  const baseItem = slug ? baselinesBySlug[slug] : undefined;
  const userOverride = slug ? userOverrides[slug] : undefined;

  const brandMattersForItem =
    slug && prefs.perItemBrandPreference && slug in prefs.perItemBrandPreference
      ? prefs.perItemBrandPreference[slug]
      : prefs.brandMatters;

  if (!baseItem && !userOverride) {
    const adReg = buildAdRegularFallback(deal, slug || null, resolvedCategory, brandMattersForItem, filteredReason);
    if (adReg) return adReg;

    return {
      ...deal,
      canonical_item: slug || null,
      category: resolvedCategory,
      verdict: "no_baseline",
      verdict_label: "No Baseline",
      savings_pct: null,
      effective_baseline: null,
      baseline_unit: deal.normalized_unit,
      comparable_unit_price: deal.unit_price,
      baseline_source: null,
      compared_against: "none",
      brand_matters_applied: brandMattersForItem,
      filtered_out_reason: filteredReason,
      size_estimated: false,
      estimated_package_label: null
    };
  }

  const targetUnit: NormalizedUnit = userOverride?.unit ?? baseItem?.unit ?? deal.normalized_unit;
  const converted = estimateComparableUnitPrice(deal, slug, baseItem, targetUnit);

  if (converted === null) {
    const adReg = buildAdRegularFallback(deal, slug || null, resolvedCategory, brandMattersForItem, filteredReason);
    if (adReg) return adReg;

    return {
      ...deal,
      canonical_item: slug || null,
      category: resolvedCategory,
      verdict: "no_baseline",
      verdict_label: "Unit Mismatch",
      savings_pct: null,
      effective_baseline: null,
      baseline_unit: targetUnit,
      comparable_unit_price: deal.unit_price,
      baseline_source: baseItem?.source ?? null,
      compared_against: "none",
      brand_matters_applied: brandMattersForItem,
      filtered_out_reason: filteredReason,
      size_estimated: false,
      estimated_package_label: null
    };
  }

  const brandKey = normalizeBrandKey(deal.brand);
  const useNameBrandTier = brandMattersForItem && !deal.is_store_brand && Boolean(brandKey);

  let effectiveBaseline: number | null = null;
  let baselineSource: string | null = null;
  let comparedAgainst: ScoredDeal["compared_against"] = "store_brand";

  if (useNameBrandTier) {
    // 1. User personal brand-specific override
    if (userOverride?.brand_overrides && brandKey in userOverride.brand_overrides) {
      effectiveBaseline = userOverride.brand_overrides[brandKey];
      baselineSource = "personal_brand_override";
      comparedAgainst = "brand_override";
    }
    // 2. Shared brand-specific override
    else if (baseItem?.brand_overrides && brandKey in baseItem.brand_overrides) {
      effectiveBaseline = baseItem.brand_overrides[brandKey].unit_price;
      baselineSource = `${baseItem.brand_overrides[brandKey].source}_brand_override`;
      comparedAgainst = "brand_override";
    }
    // 3. User personal name-brand baseline
    else if (typeof userOverride?.name_brand_baseline === "number") {
      effectiveBaseline = userOverride.name_brand_baseline;
      baselineSource = "personal_override";
      comparedAgainst = "name_brand";
    }
    // 4. Shared name-brand baseline
    else if (baseItem) {
      effectiveBaseline = baseItem.name_brand_baseline;
      baselineSource = baseItem.source;
      comparedAgainst = "name_brand";
    }
    // 5. Fallback to personal store-brand baseline if user only set one price
    else if (typeof userOverride?.store_brand_baseline === "number") {
      effectiveBaseline = userOverride.store_brand_baseline;
      baselineSource = "personal_override";
      comparedAgainst = "store_brand";
    }
  } else {
    // Compare to cheapest / store-brand baseline
    if (typeof userOverride?.store_brand_baseline === "number") {
      effectiveBaseline = userOverride.store_brand_baseline;
      baselineSource = "personal_override";
      comparedAgainst = "store_brand";
    } else if (baseItem) {
      effectiveBaseline = baseItem.store_brand_baseline;
      baselineSource = baseItem.source;
      comparedAgainst = "store_brand";
    } else if (typeof userOverride?.name_brand_baseline === "number") {
      effectiveBaseline = userOverride.name_brand_baseline;
      baselineSource = "personal_override";
      comparedAgainst = "name_brand";
    }
  }

  if (effectiveBaseline === null || effectiveBaseline <= 0) {
    const adReg = buildAdRegularFallback(deal, slug || null, resolvedCategory, brandMattersForItem, filteredReason);
    if (adReg) return adReg;

    return {
      ...deal,
      canonical_item: slug || null,
      category: resolvedCategory,
      verdict: "no_baseline",
      verdict_label: "No Baseline",
      savings_pct: null,
      effective_baseline: null,
      baseline_unit: targetUnit,
      comparable_unit_price: converted.unitPrice,
      baseline_source: null,
      compared_against: "none",
      brand_matters_applied: brandMattersForItem,
      filtered_out_reason: filteredReason,
      size_estimated: converted.estimated,
      estimated_package_label: converted.label
    };
  }

  const savingsPct = Math.round(((effectiveBaseline - converted.unitPrice) / effectiveBaseline) * 1000) / 10;
  const { verdict, verdictLabel } = buildVerdict(savingsPct, brandMattersForItem, deal.is_store_brand);

  return {
    ...deal,
    canonical_item: slug || null,
    category: resolvedCategory,
    verdict,
    verdict_label: verdictLabel,
    savings_pct: savingsPct,
    effective_baseline: roundUnitPrice(effectiveBaseline),
    baseline_unit: targetUnit,
    comparable_unit_price: converted.unitPrice,
    baseline_source: baselineSource,
    compared_against: comparedAgainst,
    brand_matters_applied: brandMattersForItem,
    filtered_out_reason: filteredReason,
    size_estimated: converted.estimated,
    estimated_package_label: converted.label
  };
}

export function scoreDeals(
  deals: ExtractedDeal[],
  baselinesBySlug: Record<string, BaselineItem>,
  userOverrides: Record<string, UserBaselineOverride>,
  prefs: ScoringPreferences
): ScoredDeal[] {
  return deals.map((d) => scoreDeal(d, baselinesBySlug, userOverrides, prefs));
}
