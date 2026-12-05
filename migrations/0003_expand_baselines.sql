-- Expanded Starter Price Book (+67 everyday US grocery staples, 126 total)
-- Covers meat/seafood, dairy, produce, canned/pantry, snacks, frozen, beverages, and household/pet items
-- frequently featured in weekly supermarket circulars.

INSERT OR REPLACE INTO baseline_prices (
  canonical_item, display_name, category, unit,
  store_brand_baseline, name_brand_baseline,
  typical_package_size, typical_package_unit,
  source, bls_series_id, bls_unit_divisor, usda_commodity, notes
) VALUES
  -- Dairy & Eggs (+8)
  ('cottage_cheese', 'Cottage Cheese', 'Dairy & Eggs', 'oz', 0.14, 0.21, 16, 'oz', 'seed', NULL, 1, 'Cottage Cheese', '16–24 oz tub'),
  ('string_cheese', 'String Cheese / Cheese Sticks', 'Dairy & Eggs', 'oz', 0.30, 0.45, 12, 'oz', 'seed', NULL, 1, 'Cheese, String', '10–12 oz pack'),
  ('cheese_slices', 'Sliced Cheese / Singles', 'Dairy & Eggs', 'oz', 0.26, 0.42, 8, 'oz', 'seed', NULL, 1, 'Cheese, Sliced', '8–12 oz pack'),
  ('half_and_half', 'Half & Half', 'Dairy & Eggs', 'fl_oz', 0.095, 0.135, 32, 'fl_oz', 'seed', NULL, 1, 'Half and Half', '32 fl oz quart'),
  ('coffee_creamer', 'Coffee Creamer', 'Dairy & Eggs', 'fl_oz', 0.09, 0.14, 32, 'fl_oz', 'seed', NULL, 1, 'Coffee Creamer', '32 fl oz bottle'),
  ('whipped_topping', 'Whipped Topping / Heavy Cream', 'Dairy & Eggs', 'oz', 0.20, 0.32, 8, 'oz', 'seed', NULL, 1, 'Whipped Topping', '8 oz tub or 16 fl oz pint'),
  ('refrigerated_dough', 'Refrigerated Biscuits / Crescent Rolls', 'Dairy & Eggs', 'oz', 0.16, 0.26, 16, 'oz', 'seed', NULL, 1, 'Refrigerated Dough', '8–16.3 oz tube'),
  ('hummus', 'Hummus', 'Dairy & Eggs', 'oz', 0.25, 0.40, 10, 'oz', 'seed', NULL, 1, 'Hummus', '10 oz tub'),

  -- Meat & Poultry (+10)
  ('pork_loin', 'Pork Loin / Tenderloin / Ribs', 'Meat & Poultry', 'lb', 3.29, 4.49, 1, 'lb', 'seed', NULL, 1, 'Pork Loin', 'Fresh per lb'),
  ('beef_roast', 'Beef Chuck / Rump Roast', 'Meat & Poultry', 'lb', 6.49, 7.99, 1, 'lb', 'seed', 'APU0000703213', 1, 'Beef Roast, Chuck', 'Fresh per lb'),
  ('beef_steak', 'Beef Steak (Sirloin / Ribeye / Strip)', 'Meat & Poultry', 'lb', 9.49, 12.99, 1, 'lb', 'seed', 'APU0000703511', 1, 'Beef Steak, Sirloin', 'Fresh per lb'),
  ('ham_sliced', 'Ham (Spiral / Steak / Sliced)', 'Meat & Poultry', 'lb', 3.49, 4.99, 1, 'lb', 'seed', 'APU0000704312', 1, 'Ham, Boneless', 'Per lb'),
  ('sausage_links', 'Breakfast / Smoked Sausage & Brats', 'Meat & Poultry', 'oz', 0.26, 0.38, 14, 'oz', 'seed', NULL, 1, 'Sausage', '12–16 oz pack'),
  ('hot_dogs', 'Hot Dogs / Beef Franks', 'Meat & Poultry', 'oz', 0.20, 0.38, 15, 'oz', 'seed', NULL, 1, 'Frankfurters', '12–16 oz pack'),
  ('shrimp_frozen', 'Raw / Cooked Shrimp', 'Meat & Poultry', 'lb', 7.99, 10.99, 1, 'lb', 'seed', NULL, 1, 'Shrimp', '12–16 oz bag'),
  ('chicken_wings', 'Chicken Wings / Drumsticks', 'Meat & Poultry', 'lb', 2.79, 3.99, 1, 'lb', 'seed', NULL, 1, 'Chicken Wings', 'Fresh or frozen per lb'),
  ('chicken_nuggets', 'Breaded Chicken Nuggets / Tenders', 'Meat & Poultry', 'oz', 0.22, 0.34, 24, 'oz', 'seed', NULL, 1, 'Chicken Nuggets', '20–32 oz bag'),
  ('rotisserie_chicken', 'Whole / Rotisserie Chicken', 'Meat & Poultry', 'lb', 1.79, 2.49, 3, 'lb', 'seed', 'APU0000706111', 1, 'Chicken, Whole', 'Whole bird (~3 lb)'),

  -- Produce (+10)
  ('lettuce_head', 'Iceberg / Romaine Lettuce', 'Produce', 'ct', 1.69, 2.49, 1, 'ct', 'seed', 'APU0000712211', 1, 'Lettuce, Iceberg', 'Per head or pack'),
  ('salad_kit', 'Chopped Salad Kit', 'Produce', 'oz', 0.29, 0.42, 11, 'oz', 'seed', NULL, 1, 'Salad Kit', '9–13 oz bag'),
  ('mushrooms', 'Fresh Mushrooms', 'Produce', 'oz', 0.24, 0.34, 8, 'oz', 'seed', NULL, 1, 'Mushrooms', '8 oz pack'),
  ('celery', 'Fresh Celery', 'Produce', 'ct', 1.69, 2.29, 1, 'ct', 'seed', NULL, 1, 'Celery', 'Per bunch'),
  ('cucumbers', 'Cucumbers', 'Produce', 'ct', 0.79, 1.29, 1, 'ct', 'seed', NULL, 1, 'Cucumbers', 'Per cucumber'),
  ('lemons_limes', 'Lemons / Limes', 'Produce', 'ct', 0.50, 0.75, 1, 'ct', 'seed', NULL, 1, 'Lemons and Limes', 'Per fruit'),
  ('berries_mixed', 'Raspberries / Blackberries', 'Produce', 'oz', 0.48, 0.65, 6, 'oz', 'seed', NULL, 1, 'Berries, Fresh', '6 oz clamshell'),
  ('cantaloupe_melon', 'Cantaloupe / Watermelon / Melon', 'Produce', 'ct', 2.99, 3.99, 1, 'ct', 'seed', NULL, 1, 'Melon', 'Per whole melon'),
  ('sweet_potatoes', 'Sweet Potatoes / Yams', 'Produce', 'lb', 1.19, 1.69, 1, 'lb', 'seed', NULL, 1, 'Sweet Potatoes', 'Per lb'),
  ('cauliflower', 'Cauliflower', 'Produce', 'ct', 2.79, 3.69, 1, 'ct', 'seed', NULL, 1, 'Cauliflower', 'Per head'),

  -- Bakery & Pantry (+16)
  ('buns_rolls', 'Hamburger / Hot Dog Buns & Dinner Rolls', 'Bakery & Pantry', 'ct', 0.22, 0.42, 8, 'ct', 'seed', NULL, 1, 'Buns and Rolls', '8–12 ct pack'),
  ('bagels_muffins', 'Bagels / English Muffins', 'Bakery & Pantry', 'ct', 0.38, 0.68, 6, 'ct', 'seed', NULL, 1, 'Bagels', '6 ct pack'),
  ('canned_soup', 'Canned Soup', 'Bakery & Pantry', 'oz', 0.095, 0.165, 18.5, 'oz', 'seed', NULL, 1, 'Soup, Canned', '10.5–19 oz can'),
  ('canned_chili', 'Canned Chili', 'Bakery & Pantry', 'oz', 0.13, 0.20, 15, 'oz', 'seed', NULL, 1, 'Chili, Canned', '15 oz can'),
  ('broth_stock', 'Chicken / Beef / Vegetable Broth', 'Bakery & Pantry', 'fl_oz', 0.05, 0.095, 32, 'fl_oz', 'seed', NULL, 1, 'Broth', '32 fl oz carton'),
  ('canned_vegetables', 'Canned Corn / Green Beans / Peas', 'Bakery & Pantry', 'oz', 0.06, 0.105, 14.5, 'oz', 'seed', NULL, 1, 'Vegetables, Canned', '14.5–15 oz can'),
  ('pasta_rice_sides', 'Seasoned Pasta & Rice Sides', 'Bakery & Pantry', 'oz', 0.24, 0.34, 4.4, 'oz', 'seed', NULL, 1, 'Pasta Sides', '4–5.7 oz pouch'),
  ('boxed_dinner_helper', 'Boxed Skillet Dinner Mix', 'Bakery & Pantry', 'oz', 0.22, 0.36, 6, 'oz', 'seed', NULL, 1, 'Skillet Dinner', '5.5–7 oz box'),
  ('jam_jelly', 'Fruit Jam / Jelly / Preserves', 'Bakery & Pantry', 'oz', 0.14, 0.24, 18, 'oz', 'seed', NULL, 1, 'Jam and Jelly', '18–32 oz jar'),
  ('pancake_syrup', 'Pancake & Waffle Syrup', 'Bakery & Pantry', 'fl_oz', 0.10, 0.18, 24, 'fl_oz', 'seed', NULL, 1, 'Syrup', '24 fl oz bottle'),
  ('baking_mix', 'Pancake / Cake / Brownie Mix', 'Bakery & Pantry', 'oz', 0.11, 0.18, 18, 'oz', 'seed', NULL, 1, 'Baking Mix', '15–32 oz box'),
  ('chocolate_chips', 'Chocolate Chips / Baking Morsels', 'Bakery & Pantry', 'oz', 0.23, 0.36, 12, 'oz', 'seed', NULL, 1, 'Chocolate Chips', '10–12 oz bag'),
  ('salad_dressing', 'Salad Dressing', 'Bakery & Pantry', 'fl_oz', 0.13, 0.24, 16, 'fl_oz', 'seed', NULL, 1, 'Salad Dressing', '16 fl oz bottle'),
  ('salsa', 'Jarred Salsa', 'Bakery & Pantry', 'oz', 0.14, 0.24, 16, 'oz', 'seed', NULL, 1, 'Salsa', '16 oz jar'),
  ('bbq_sauce', 'BBQ / Hot / Cooking Sauce', 'Bakery & Pantry', 'oz', 0.09, 0.17, 18, 'oz', 'seed', NULL, 1, 'Barbecue Sauce', '12–18 oz bottle'),
  ('cooking_oil', 'Vegetable / Canola Oil', 'Bakery & Pantry', 'fl_oz', 0.075, 0.115, 48, 'fl_oz', 'seed', NULL, 1, 'Vegetable Oil', '48 fl oz bottle'),

  -- Beverages & Snacks (+11)
  ('crackers', 'Crackers (Saltines / Cheese / Butter)', 'Beverages & Snacks', 'oz', 0.22, 0.38, 12, 'oz', 'seed', NULL, 1, 'Crackers', '7–13.7 oz box'),
  ('cookies', 'Packaged Cookies', 'Beverages & Snacks', 'oz', 0.20, 0.36, 14, 'oz', 'seed', NULL, 1, 'Cookies', '10–15 oz pack'),
  ('granola_bars', 'Granola / Cereal / Protein Bars', 'Beverages & Snacks', 'ct', 0.38, 0.65, 6, 'ct', 'seed', NULL, 1, 'Granola Bars', '5–8 ct box'),
  ('popcorn', 'Microwave / Bagged Popcorn', 'Beverages & Snacks', 'oz', 0.24, 0.42, 12, 'oz', 'seed', NULL, 1, 'Popcorn', '6–16 oz pack'),
  ('peanuts_nuts', 'Peanuts / Almonds / Mixed Nuts', 'Beverages & Snacks', 'oz', 0.24, 0.44, 16, 'oz', 'seed', NULL, 1, 'Nuts, Roasted', '10–16 oz jar/bag'),
  ('candy_chocolate', 'Candy / Chocolate Bags', 'Beverages & Snacks', 'oz', 0.32, 0.48, 10, 'oz', 'seed', NULL, 1, 'Candy', '8–12 oz bag'),
  ('apple_juice', 'Apple / Cranberry / Fruit Juice', 'Beverages & Snacks', 'fl_oz', 0.04, 0.065, 64, 'fl_oz', 'seed', NULL, 1, 'Fruit Juice', '64 fl oz bottle'),
  ('sports_drinks', 'Sports Drinks', 'Beverages & Snacks', 'fl_oz', 0.045, 0.065, 28, 'fl_oz', 'seed', NULL, 1, 'Sports Drink', '28 fl oz bottle'),
  ('bottled_water', 'Bottled Water Pack', 'Beverages & Snacks', 'ct', 0.17, 0.26, 24, 'ct', 'seed', NULL, 1, 'Bottled Water', '24-pack bottles'),
  ('iced_tea', 'Iced Tea / Lemonade', 'Beverages & Snacks', 'fl_oz', 0.04, 0.065, 59, 'fl_oz', 'seed', NULL, 1, 'Iced Tea', '52–64 fl oz bottle'),
  ('coffee_pods', 'Single-Serve Coffee Pods', 'Beverages & Snacks', 'ct', 0.42, 0.72, 12, 'ct', 'seed', NULL, 1, 'Coffee Pods', '10–12 ct box'),

  -- Frozen & Household (+12)
  ('frozen_meals', 'Frozen Entrees / Dinners', 'Frozen & Household', 'oz', 0.24, 0.36, 11, 'oz', 'seed', NULL, 1, 'Frozen Meals', '9–15 oz box'),
  ('frozen_fries_tots', 'Frozen French Fries / Tater Tots', 'Frozen & Household', 'oz', 0.11, 0.17, 28, 'oz', 'seed', NULL, 1, 'Frozen Potatoes', '20–32 oz bag'),
  ('frozen_waffles', 'Frozen Waffles / Pancakes', 'Frozen & Household', 'ct', 0.24, 0.42, 10, 'ct', 'seed', NULL, 1, 'Frozen Waffles', '10 ct box'),
  ('garlic_bread_frozen', 'Frozen Garlic Bread / Texas Toast', 'Frozen & Household', 'oz', 0.20, 0.32, 11.25, 'oz', 'seed', NULL, 1, 'Garlic Bread', '10–14 oz box'),
  ('ice_cream_novelties', 'Ice Cream Bars / Cones / Sandwiches', 'Frozen & Household', 'ct', 0.55, 0.95, 6, 'ct', 'seed', NULL, 1, 'Ice Cream Novelties', '4–12 ct box'),
  ('frozen_fruit', 'Frozen Berries / Fruit', 'Frozen & Household', 'oz', 0.22, 0.32, 16, 'oz', 'seed', NULL, 1, 'Frozen Fruit', '12–16 oz bag'),
  ('toilet_paper', 'Bath Tissue / Toilet Paper', 'Frozen & Household', 'roll', 0.85, 1.45, 12, 'roll', 'seed', NULL, 1, 'Toilet Paper', 'Per mega/double roll'),
  ('facial_tissue', 'Facial Tissue', 'Frozen & Household', 'ct', 0.012, 0.02, 144, 'ct', 'seed', NULL, 1, 'Facial Tissue', '120–160 ct box'),
  ('dish_soap', 'Dishwashing Liquid / Pods', 'Frozen & Household', 'fl_oz', 0.11, 0.20, 24, 'fl_oz', 'seed', NULL, 1, 'Dish Soap', '18–28 fl oz bottle'),
  ('trash_bags', 'Kitchen Trash Bags', 'Frozen & Household', 'ct', 0.18, 0.28, 40, 'ct', 'seed', NULL, 1, 'Trash Bags', '34–45 ct box'),
  ('cat_litter', 'Cat Litter', 'Frozen & Household', 'lb', 0.55, 0.95, 20, 'lb', 'seed', NULL, 1, 'Cat Litter', '14–20 lb jug/box'),
  ('pet_food_dry', 'Dry Dog / Cat Food', 'Frozen & Household', 'lb', 1.15, 1.85, 15, 'lb', 'seed', NULL, 1, 'Pet Food', '12–18 lb bag');

-- Additional national brand-specific everyday baselines
INSERT OR REPLACE INTO baseline_brand_overrides (canonical_item, brand, brand_normalized, unit_price, source) VALUES
  ('canned_soup', 'Campbell''s', 'campbells', 0.17, 'seed'),
  ('cereal_breakfast', 'General Mills', 'general mills', 0.36, 'seed'),
  ('cereal_breakfast', 'Kellogg''s', 'kelloggs', 0.35, 'seed'),
  ('refrigerated_dough', 'Pillsbury', 'pillsbury', 0.27, 'seed'),
  ('greek_yogurt', 'Dannon', 'dannon', 0.22, 'seed'),
  ('toilet_paper', 'Charmin', 'charmin', 1.65, 'seed'),
  ('dish_soap', 'Dawn', 'dawn', 0.22, 'seed'),
  ('almond_milk', 'Planet Oat', 'planet oat', 0.068, 'seed'),
  ('salad_kit', 'Dole', 'dole', 0.43, 'seed'),
  ('pasta_rice_sides', 'Knorr', 'knorr', 0.34, 'seed'),
  ('frozen_meals', 'Marie Callender''s', 'marie callenders', 0.35, 'seed'),
  ('crackers', 'Nabisco', 'nabisco', 0.39, 'seed'),
  ('bacon', 'Farmland', 'farmland', 0.46, 'seed'),
  ('ice_cream', 'Blue Bunny', 'blue bunny', 0.115, 'seed'),
  ('ice_cream', 'Kemps', 'kemps', 0.105, 'seed'),
  ('cheddar_cheese_block', 'Crystal Farms', 'crystal farms', 0.39, 'seed'),
  ('cheese_slices', 'Sargento', 'sargento', 0.48, 'seed'),
  ('sports_drinks', 'Gatorade', 'gatorade', 0.068, 'seed');
