-- Starter Price Book for Price Pantry (~56 everyday US grocery staples)
-- Store-brand vs name-brand everyday baselines normalized to unit price ($/unit).
-- Includes real BLS CPI Average Retail Food Price series IDs & USDA AMS commodity hints
-- for automated weekly refreshes via the Worker Cron Trigger (or POST /api/baselines/refresh).

INSERT OR REPLACE INTO baseline_prices (
  canonical_item, display_name, category, unit,
  store_brand_baseline, name_brand_baseline,
  typical_package_size, typical_package_unit,
  source, bls_series_id, bls_unit_divisor, usda_commodity, notes
) VALUES
  -- Dairy & Eggs
  ('milk_whole', 'Whole Milk', 'Dairy & Eggs', 'gal', 3.49, 4.79, 1, 'gal', 'seed', 'APU0000709112', 1, 'Milk, Whole', 'Everyday gallon baseline'),
  ('eggs_large', 'Large Eggs (Grade A)', 'Dairy & Eggs', 'ct', 0.28, 0.42, 12, 'ct', 'seed', 'APU0000708111', 12, 'Eggs, Grade A Large', 'Per egg; 12 ct carton'),
  ('butter_salted', 'Salted Butter', 'Dairy & Eggs', 'lb', 4.19, 5.79, 1, 'lb', 'seed', 'APU0000FS1101', 1, 'Butter', '16 oz / 4 sticks'),
  ('cheddar_cheese_block', 'Cheddar Cheese (Block/Shred)', 'Dairy & Eggs', 'oz', 0.25, 0.40, 8, 'oz', 'seed', 'APU0000710212', 16, 'Cheese, Natural Cheddar', '8 oz block or bag'),
  ('mozzarella_shredded', 'Shredded Mozzarella', 'Dairy & Eggs', 'oz', 0.25, 0.39, 8, 'oz', 'seed', NULL, 1, 'Cheese, Mozzarella', '8 oz bag'),
  ('cream_cheese', 'Cream Cheese', 'Dairy & Eggs', 'oz', 0.22, 0.42, 8, 'oz', 'seed', NULL, 1, 'Cream Cheese', '8 oz brick'),
  ('greek_yogurt', 'Greek Yogurt', 'Dairy & Eggs', 'oz', 0.13, 0.22, 32, 'oz', 'seed', NULL, 1, 'Yogurt, Greek', '32 oz tub or 5.3 oz cups'),
  ('sour_cream', 'Sour Cream', 'Dairy & Eggs', 'oz', 0.13, 0.20, 16, 'oz', 'seed', NULL, 1, 'Sour Cream', '16 oz tub'),
  ('ice_cream', 'Ice Cream', 'Dairy & Eggs', 'fl_oz', 0.065, 0.115, 48, 'fl_oz', 'seed', 'APU0000710411', 64, 'Ice Cream', '48 fl oz carton'),
  ('almond_milk', 'Almond Milk', 'Dairy & Eggs', 'fl_oz', 0.045, 0.065, 64, 'fl_oz', 'seed', NULL, 1, 'Plant Milk', 'Half-gallon carton'),

  -- Meat & Poultry
  ('chicken_breast_boneless', 'Boneless Skinless Chicken Breast', 'Meat & Poultry', 'lb', 3.49, 4.99, 1, 'lb', 'seed', 'APU0000706111', 1, 'Chicken Breast, Boneless', 'Fresh family/standard pack'),
  ('chicken_thighs', 'Chicken Thighs', 'Meat & Poultry', 'lb', 2.29, 3.29, 1, 'lb', 'seed', 'APU0000706212', 1, 'Chicken Thighs', 'Bone-in or boneless avg'),
  ('ground_beef_80_20', 'Ground Beef (80/20)', 'Meat & Poultry', 'lb', 5.29, 6.49, 1, 'lb', 'seed', 'APU0000703112', 1, 'Ground Beef 80-84%', 'Fresh ground chuck'),
  ('ground_turkey', 'Ground Turkey (93/7)', 'Meat & Poultry', 'lb', 4.49, 5.79, 1, 'lb', 'seed', NULL, 1, 'Ground Turkey', '16 oz tray'),
  ('bacon', 'Sliced Bacon', 'Meat & Poultry', 'oz', 0.34, 0.50, 16, 'oz', 'seed', 'APU0000704111', 16, 'Bacon, Sliced', '12–16 oz pack'),
  ('pork_chops', 'Pork Chops (Boneless)', 'Meat & Poultry', 'lb', 3.79, 4.79, 1, 'lb', 'seed', 'APU0000704212', 1, 'Pork Chops, Boneless', 'Center-cut'),
  ('salmon_fillet', 'Atlantic Salmon Fillet', 'Meat & Poultry', 'lb', 9.99, 12.49, 1, 'lb', 'seed', NULL, 1, 'Salmon Fillet', 'Fresh or frozen'),
  ('deli_turkey', 'Deli Sliced Turkey', 'Meat & Poultry', 'oz', 0.44, 0.65, 9, 'oz', 'seed', NULL, 1, 'Deli Turkey', 'Pre-packaged tub'),

  -- Produce
  ('bananas', 'Bananas', 'Produce', 'lb', 0.59, 0.79, 1, 'lb', 'seed', 'APU0000711211', 1, 'Bananas', 'Conventional vs organic/premium'),
  ('apples', 'Apples (Gala / Fuji / Honeycrisp)', 'Produce', 'lb', 1.49, 2.29, 3, 'lb', 'seed', 'APU0000711111', 1, 'Apples', 'Bagged or loose'),
  ('oranges', 'Navel Oranges', 'Produce', 'lb', 1.29, 1.89, 3, 'lb', 'seed', 'APU0000711311', 1, 'Oranges, Navel', 'Loose or 3–4 lb bag'),
  ('strawberries', 'Strawberries', 'Produce', 'oz', 0.21, 0.28, 16, 'oz', 'seed', 'APU0000711415', 16, 'Strawberries', '1 lb clamshell'),
  ('blueberries', 'Blueberries', 'Produce', 'oz', 0.30, 0.42, 6, 'oz', 'seed', NULL, 1, 'Blueberries', '6–18 oz clamshell'),
  ('grapes', 'Seedless Grapes', 'Produce', 'lb', 2.49, 3.29, 1, 'lb', 'seed', 'APU0000711412', 1, 'Grapes, Seedless', 'Red or green'),
  ('avocados', 'Hass Avocados', 'Produce', 'ct', 0.99, 1.49, 1, 'ct', 'seed', NULL, 1, 'Avocados, Hass', 'Medium/large each'),
  ('potatoes_russet', 'Russet Potatoes', 'Produce', 'lb', 0.79, 1.09, 5, 'lb', 'seed', 'APU0000712112', 1, 'Potatoes, Russet', '5 lb bag'),
  ('onions_yellow', 'Yellow Onions', 'Produce', 'lb', 0.99, 1.39, 3, 'lb', 'seed', NULL, 1, 'Onions, Yellow', '3 lb bag'),
  ('tomatoes_roma', 'Roma / Vine Tomatoes', 'Produce', 'lb', 1.69, 2.49, 1, 'lb', 'seed', 'APU0000712311', 1, 'Tomatoes, Field Grown', 'Loose per lb'),
  ('broccoli_crowns', 'Broccoli Crowns', 'Produce', 'lb', 1.79, 2.49, 1, 'lb', 'seed', 'APU0000712401', 1, 'Broccoli', 'Fresh crowns'),
  ('baby_spinach', 'Baby Spinach / Salad Mix', 'Produce', 'oz', 0.35, 0.55, 5, 'oz', 'seed', NULL, 1, 'Spinach, Packaged', '5–10 oz clamshell'),
  ('carrots_baby', 'Baby Carrots', 'Produce', 'oz', 0.09, 0.14, 16, 'oz', 'seed', NULL, 1, 'Carrots, Baby', '16 oz bag'),
  ('bell_peppers', 'Bell Peppers', 'Produce', 'ct', 0.99, 1.49, 1, 'ct', 'seed', NULL, 1, 'Peppers, Bell', 'Per pepper'),

  -- Bakery & Grains
  ('bread_sandwich', 'Sandwich Bread', 'Bakery & Pantry', 'oz', 0.09, 0.19, 20, 'oz', 'seed', 'APU0000702111', 16, 'Bread, White', '20–24 oz loaf'),
  ('tortillas_flour', 'Flour Tortillas', 'Bakery & Pantry', 'ct', 0.22, 0.36, 10, 'ct', 'seed', NULL, 1, 'Tortillas', '10 ct pack'),
  ('pasta_dry', 'Dry Pasta (Spaghetti / Penne)', 'Bakery & Pantry', 'oz', 0.075, 0.125, 16, 'oz', 'seed', 'APU0000701322', 16, 'Spaghetti and Macaroni', '16 oz box'),
  ('mac_and_cheese', 'Boxed Mac & Cheese', 'Bakery & Pantry', 'oz', 0.11, 0.21, 7.25, 'oz', 'seed', NULL, 1, 'Macaroni and Cheese', '7.25 oz box'),
  ('rice_white', 'Long-Grain White Rice', 'Bakery & Pantry', 'oz', 0.065, 0.11, 32, 'oz', 'seed', 'APU0000701312', 16, 'Rice, White', '2–5 lb bag'),
  ('oats_rolled', 'Rolled / Old Fashioned Oats', 'Bakery & Pantry', 'oz', 0.10, 0.16, 42, 'oz', 'seed', NULL, 1, 'Oatmeal', '42 oz canister'),
  ('cereal_breakfast', 'Breakfast Cereal', 'Bakery & Pantry', 'oz', 0.17, 0.34, 12, 'oz', 'seed', NULL, 1, 'Breakfast Cereal', 'Standard box'),
  ('flour_all_purpose', 'All-Purpose Flour', 'Bakery & Pantry', 'lb', 0.55, 0.95, 5, 'lb', 'seed', 'APU0000701111', 1, 'Flour, White', '5 lb bag'),

  -- Pantry Staples & Condiments
  ('peanut_butter', 'Peanut Butter', 'Bakery & Pantry', 'oz', 0.12, 0.22, 16, 'oz', 'seed', 'APU0000716141', 16, 'Peanut Butter', '16–40 oz jar'),
  ('olive_oil_extra_virgin', 'Extra Virgin Olive Oil', 'Bakery & Pantry', 'fl_oz', 0.42, 0.62, 16.9, 'fl_oz', 'seed', NULL, 1, 'Olive Oil', '500 ml / 16.9 fl oz bottle'),
  ('canned_tomatoes', 'Canned Crushed / Diced Tomatoes', 'Bakery & Pantry', 'oz', 0.065, 0.105, 14.5, 'oz', 'seed', NULL, 1, 'Tomatoes, Canned', '14.5–28 oz can'),
  ('pasta_sauce', 'Marinara / Pasta Sauce', 'Bakery & Pantry', 'oz', 0.08, 0.16, 24, 'oz', 'seed', NULL, 1, 'Pasta Sauce', '24 oz jar'),
  ('black_beans_canned', 'Canned Black / Pinto Beans', 'Bakery & Pantry', 'oz', 0.06, 0.10, 15, 'oz', 'seed', NULL, 1, 'Beans, Canned', '15 oz can'),
  ('canned_tuna', 'Chunk Light Tuna (Canned)', 'Bakery & Pantry', 'oz', 0.20, 0.32, 5, 'oz', 'seed', NULL, 1, 'Tuna, Canned', '5 oz can'),
  ('ketchup', 'Tomato Ketchup', 'Bakery & Pantry', 'oz', 0.07, 0.14, 32, 'oz', 'seed', NULL, 1, 'Ketchup', '20–38 oz bottle'),
  ('mayonnaise', 'Mayonnaise', 'Bakery & Pantry', 'fl_oz', 0.13, 0.22, 30, 'fl_oz', 'seed', NULL, 1, 'Mayonnaise', '30 fl oz jar'),
  ('sugar_granulated', 'Granulated White Sugar', 'Bakery & Pantry', 'lb', 0.85, 1.15, 4, 'lb', 'seed', 'APU0000715211', 1, 'Sugar, White', '4 lb bag'),

  -- Beverages & Snacks
  ('coffee_ground', 'Ground Coffee', 'Beverages & Snacks', 'oz', 0.36, 0.62, 12, 'oz', 'seed', 'APU0000717311', 16, 'Coffee, Ground', '11–30 oz bag/can'),
  ('orange_juice', 'Orange Juice (Not From Concentrate)', 'Beverages & Snacks', 'fl_oz', 0.06, 0.095, 52, 'fl_oz', 'seed', 'APU0000713111', 64, 'Orange Juice', '52 fl oz carafe'),
  ('soda_12pk', 'Soda (12 oz Cans)', 'Beverages & Snacks', 'ct', 0.38, 0.68, 12, 'ct', 'seed', NULL, 1, 'Carbonated Soft Drinks', '12-pack cans'),
  ('sparkling_water', 'Sparkling Water (12 oz Cans)', 'Beverages & Snacks', 'ct', 0.34, 0.54, 12, 'ct', 'seed', NULL, 1, 'Sparkling Water', '8–12 pack'),
  ('potato_chips', 'Potato Chips', 'Beverages & Snacks', 'oz', 0.28, 0.55, 8, 'oz', 'seed', 'APU0000718311', 16, 'Potato Chips', '8 oz bag'),
  ('tortilla_chips', 'Tortilla Chips', 'Beverages & Snacks', 'oz', 0.20, 0.40, 11, 'oz', 'seed', NULL, 1, 'Tortilla Chips', '10–13 oz bag'),

  -- Frozen & Household
  ('frozen_pizza', 'Frozen Pizza', 'Frozen & Household', 'oz', 0.22, 0.36, 20, 'oz', 'seed', NULL, 1, 'Frozen Pizza', '12–28 oz box'),
  ('frozen_vegetables', 'Frozen Mixed Vegetables / Broccoli', 'Frozen & Household', 'oz', 0.10, 0.17, 12, 'oz', 'seed', NULL, 1, 'Vegetables, Frozen', '12 oz steamable bag'),
  ('paper_towels', 'Paper Towels (Double Roll)', 'Frozen & Household', 'roll', 1.25, 2.15, 6, 'roll', 'seed', NULL, 1, 'Paper Towels', 'Per double roll'),
  ('laundry_detergent', 'Liquid Laundry Detergent', 'Frozen & Household', 'fl_oz', 0.09, 0.19, 92, 'fl_oz', 'seed', NULL, 1, 'Laundry Detergent', '92 fl oz jug');

-- Brand-specific everyday baseline overrides (active when "Brand matters" is enabled)
INSERT OR REPLACE INTO baseline_brand_overrides (canonical_item, brand, brand_normalized, unit_price, source) VALUES
  ('mac_and_cheese', 'Kraft', 'kraft', 0.19, 'seed'),
  ('cheddar_cheese_block', 'Kraft', 'kraft', 0.42, 'seed'),
  ('cheddar_cheese_block', 'Tillamook', 'tillamook', 0.52, 'seed'),
  ('butter_salted', 'Kerrygold', 'kerrygold', 7.98, 'seed'),
  ('butter_salted', 'Land O Lakes', 'land o lakes', 5.79, 'seed'),
  ('greek_yogurt', 'Chobani', 'chobani', 0.23, 'seed'),
  ('greek_yogurt', 'Fage', 'fage', 0.25, 'seed'),
  ('pasta_dry', 'Barilla', 'barilla', 0.125, 'seed'),
  ('pasta_sauce', 'Rao''s', 'raos', 0.33, 'seed'),
  ('peanut_butter', 'Jif', 'jif', 0.22, 'seed'),
  ('ketchup', 'Heinz', 'heinz', 0.145, 'seed'),
  ('cream_cheese', 'Philadelphia', 'philadelphia', 0.45, 'seed'),
  ('soda_12pk', 'Coca-Cola', 'coca-cola', 0.72, 'seed'),
  ('soda_12pk', 'Pepsi', 'pepsi', 0.70, 'seed'),
  ('potato_chips', 'Lay''s', 'lays', 0.56, 'seed'),
  ('laundry_detergent', 'Tide', 'tide', 0.21, 'seed'),
  ('paper_towels', 'Bounty', 'bounty', 2.45, 'seed');
