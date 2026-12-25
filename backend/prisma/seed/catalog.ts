import { randInt, type DbClient } from "./config.js";

export interface CategorySpec {
  name: string;
  slug: string;
}

export const SEED_CATEGORIES: readonly CategorySpec[] = [
  { name: "Electronics", slug: "electronics" },
  { name: "Fashion", slug: "fashion" },
  { name: "Home & Kitchen", slug: "home-kitchen" },
  { name: "Beauty", slug: "beauty" },
  { name: "Grocery", slug: "grocery" },
  { name: "Books", slug: "books" },
  { name: "Sports", slug: "sports" },
  { name: "Toys", slug: "toys" },
] as const;

interface ProductTemplate {
  sku: string;
  name: string;
  description: string;
  categorySlug: string;
  pricePaise: number;
  stockOverride?: number;
}

const PRODUCT_TEMPLATES: readonly ProductTemplate[] = [
  // Electronics (8)
  {
    sku: "ELEC-001",
    name: "boAt Rockerz 450 Wireless Headphones",
    description: "Bluetooth over-ear headphones with 15-hour playback.",
    categorySlug: "electronics",
    pricePaise: 149900,
  },
  {
    sku: "ELEC-002",
    name: "Noise ColorFit Pro 4 Smartwatch",
    description: "AMOLED display smartwatch with SpO2 and heart rate monitor.",
    categorySlug: "electronics",
    pricePaise: 299900,
  },
  {
    sku: "ELEC-003",
    name: "Mi 20000mAh Power Bank 3i",
    description: "Triple output fast-charging lithium polymer power bank.",
    categorySlug: "electronics",
    pricePaise: 199900,
  },
  {
    sku: "ELEC-004",
    name: "OnePlus Nord Buds 2 TWS",
    description: "True wireless earbuds with active noise cancellation.",
    categorySlug: "electronics",
    pricePaise: 279900,
  },
  {
    sku: "ELEC-005",
    name: "Logitech M331 Silent Plus Mouse",
    description: "Wireless ergonomic mouse with 24-month battery life.",
    categorySlug: "electronics",
    pricePaise: 129500,
  },
  {
    sku: "ELEC-006",
    name: "SanDisk Ultra 128GB USB 3.0 Drive",
    description: "High-speed USB flash drive up to 130MB/s read speed.",
    categorySlug: "electronics",
    pricePaise: 89900,
    stockOverride: 4, // low stock
  },
  {
    sku: "ELEC-007",
    name: "TP-Link Archer C6 Gigabit Router",
    description: "AC1200 dual-band MU-MIMO Wi-Fi router.",
    categorySlug: "electronics",
    pricePaise: 249900,
  },
  {
    sku: "ELEC-008",
    name: "Kindle Paperwhite 11th Gen 16GB",
    description: "6.8-inch glare-free display e-reader with adjustable warm light.",
    categorySlug: "electronics",
    pricePaise: 1399900,
    stockOverride: 0, // out of stock
  },

  // Fashion (8)
  {
    sku: "FASH-001",
    name: "Fabindia Cotton Kurta",
    description: "Handloom breathable straight cotton kurta.",
    categorySlug: "fashion",
    pricePaise: 179900,
  },
  {
    sku: "FASH-002",
    name: "Levi's 511 Slim Fit Jeans",
    description: "Stretch denim slim-fit jeans in indigo wash.",
    categorySlug: "fashion",
    pricePaise: 299900,
  },
  {
    sku: "FASH-003",
    name: "Allen Solly Polo T-Shirt",
    description: "Classic pique knit cotton polo shirt.",
    categorySlug: "fashion",
    pricePaise: 109900,
  },
  {
    sku: "FASH-004",
    name: "Biba Printed Anarkali Suit Set",
    description: "Three-piece festive cotton blend suit with dupatta.",
    categorySlug: "fashion",
    pricePaise: 349900,
    stockOverride: 6, // low stock
  },
  {
    sku: "FASH-005",
    name: "Puma Unisex Running Sneakers",
    description: "Lightweight mesh upper sneakers with cushioned sole.",
    categorySlug: "fashion",
    pricePaise: 329900,
  },
  {
    sku: "FASH-006",
    name: "Titan Neo Analog Watch",
    description: "Stainless steel case with leather strap, water resistant.",
    categorySlug: "fashion",
    pricePaise: 449500,
  },
  {
    sku: "FASH-007",
    name: "Wildcraft 35L Laptop Backpack",
    description: "Water-resistant daily commute backpack with padded sleeve.",
    categorySlug: "fashion",
    pricePaise: 189900,
  },
  {
    sku: "FASH-008",
    name: "Fastrack Polarized Wayfarer Sunglasses",
    description: "UV400 protected polarized sunglasses.",
    categorySlug: "fashion",
    pricePaise: 119900,
    stockOverride: 0, // out of stock
  },

  // Home & Kitchen (8)
  {
    sku: "HOME-001",
    name: "Prestige Svachh Pressure Cooker 5L",
    description: "Hard-anodized induction-compatible pressure cooker.",
    categorySlug: "home-kitchen",
    pricePaise: 269500,
  },
  {
    sku: "HOME-002",
    name: "Milton Thermosteel Flask 1000ml",
    description: "Double-walled vacuum insulated stainless steel bottle.",
    categorySlug: "home-kitchen",
    pricePaise: 99900,
  },
  {
    sku: "HOME-003",
    name: "Philips 750W Mixer Grinder",
    description: "3 stainless steel jars with heavy-duty copper motor.",
    categorySlug: "home-kitchen",
    pricePaise: 369900,
  },
  {
    sku: "HOME-004",
    name: "Bombay Dyeing Cotton Bedsheet Set",
    description: "King-size 100% cotton double bedsheet with 2 pillow covers.",
    categorySlug: "home-kitchen",
    pricePaise: 149900,
  },
  {
    sku: "HOME-005",
    name: "Borosil Klip-N-Store Glass Lunchbox Set",
    description: "Set of 3 microwave-safe borosilicate glass containers.",
    categorySlug: "home-kitchen",
    pricePaise: 114900,
    stockOverride: 5, // low stock
  },
  {
    sku: "HOME-006",
    name: "Pigeon Electric Kettle 1.5L",
    description: "Stainless steel rapid-boil kettle with auto shut-off.",
    categorySlug: "home-kitchen",
    pricePaise: 74900,
  },
  {
    sku: "HOME-007",
    name: "Solimo Microfiber Pillow Pair",
    description: "Hypoallergenic soft-fill sleeping pillows (set of 2).",
    categorySlug: "home-kitchen",
    pricePaise: 69900,
  },
  {
    sku: "HOME-008",
    name: "Eureka Forbes Quick Clean Vacuum",
    description: "Compact 1200W dry vacuum cleaner with HEPA filter.",
    categorySlug: "home-kitchen",
    pricePaise: 399900,
  },

  // Beauty (7)
  {
    sku: "BEAU-001",
    name: "Minimalist 10% Niacinamide Serum 30ml",
    description: "Oil-balancing face serum with zinc for clearer skin.",
    categorySlug: "beauty",
    pricePaise: 59900,
  },
  {
    sku: "BEAU-002",
    name: "Mamaearth Onion Hair Oil 250ml",
    description: "Redensyl and onion oil blend for hair fall control.",
    categorySlug: "beauty",
    pricePaise: 49900,
  },
  {
    sku: "BEAU-003",
    name: "Lakme Absolute Matte Lip Color",
    description: "Long-wear velvety matte liquid lipstick.",
    categorySlug: "beauty",
    pricePaise: 75000,
  },
  {
    sku: "BEAU-004",
    name: "Cetaphil Gentle Skin Cleanser 250ml",
    description: "Soap-free hydrating cleanser for sensitive skin.",
    categorySlug: "beauty",
    pricePaise: 62500,
    stockOverride: 7, // low stock
  },
  {
    sku: "BEAU-005",
    name: "Forest Essentials Rosewater Mist 130ml",
    description: "Steam-distilled pure Kannauj rose facial toner.",
    categorySlug: "beauty",
    pricePaise: 125000,
  },
  {
    sku: "BEAU-006",
    name: "The Derma Co 1% Hyaluronic Sunscreen 50g",
    description: "SPF 50 PA++++ lightweight gel sunscreen without white cast.",
    categorySlug: "beauty",
    pricePaise: 49900,
  },
  {
    sku: "BEAU-007",
    name: "Philips Beard Trimmer Series 3000",
    description: "Cordless trimmer with 20 length settings and DuraPower.",
    categorySlug: "beauty",
    pricePaise: 169500,
    stockOverride: 0, // out of stock
  },

  // Grocery (8)
  {
    sku: "GROC-001",
    name: "Tata Tea Gold Assam Blend 1kg",
    description: "Rich aroma CTC tea blended with 15% long leaves.",
    categorySlug: "grocery",
    pricePaise: 56000,
  },
  {
    sku: "GROC-002",
    name: "India Gate Basmati Rice Classic 5kg",
    description: "Aged extra-long grain aromatic basmati rice.",
    categorySlug: "grocery",
    pricePaise: 94900,
  },
  {
    sku: "GROC-003",
    name: "Happilo California Almonds 500g",
    description: "Premium raw whole almonds in resealable pouch.",
    categorySlug: "grocery",
    pricePaise: 54900,
  },
  {
    sku: "GROC-004",
    name: "Saffola Gold Cooking Oil 5L Jar",
    description: "Blended rice bran and corn oil for everyday cooking.",
    categorySlug: "grocery",
    pricePaise: 109900,
  },
  {
    sku: "GROC-005",
    name: "Blue Tokai Attikan Estate Coffee 250g",
    description: "Medium-dark roast whole bean Arabica from Chikmagalur.",
    categorySlug: "grocery",
    pricePaise: 52000,
    stockOverride: 3, // low stock
  },
  {
    sku: "GROC-006",
    name: "Organic India Wild Forest Honey 500g",
    description: "Unprocessed multifloral honey from Himalayan forests.",
    categorySlug: "grocery",
    pricePaise: 39500,
  },
  {
    sku: "GROC-007",
    name: "Pintola All Natural Peanut Butter 1kg",
    description: "Unsweetened crunchy roasted peanut butter.",
    categorySlug: "grocery",
    pricePaise: 42500,
  },
  {
    sku: "GROC-008",
    name: "Aashirvaad Shudh Chakki Atta 10kg",
    description: "100% whole wheat flour with zero maida.",
    categorySlug: "grocery",
    pricePaise: 48500,
  },

  // Books (7)
  {
    sku: "BOOK-001",
    name: "Atomic Habits by James Clear",
    description: "Paperback edition on building good habits and breaking bad ones.",
    categorySlug: "books",
    pricePaise: 49900,
  },
  {
    sku: "BOOK-002",
    name: "The Psychology of Money by Morgan Housel",
    description: "Timeless lessons on wealth, greed, and happiness.",
    categorySlug: "books",
    pricePaise: 34900,
  },
  {
    sku: "BOOK-003",
    name: "Ikigai: The Japanese Secret",
    description: "Hardcover guide to a long and happy life.",
    categorySlug: "books",
    pricePaise: 39900,
  },
  {
    sku: "BOOK-004",
    name: "Indians: A Brief History of a Civilization",
    description: "Comprehensive history of the Indian subcontinent by Namit Arora.",
    categorySlug: "books",
    pricePaise: 59900,
  },
  {
    sku: "BOOK-005",
    name: "Designing Data-Intensive Applications",
    description: "Foundational systems engineering reference by Martin Kleppmann.",
    categorySlug: "books",
    pricePaise: 149900,
    stockOverride: 8, // low stock
  },
  {
    sku: "BOOK-006",
    name: "Deep Work by Cal Newport",
    description: "Rules for focused success in a distracted world.",
    categorySlug: "books",
    pricePaise: 37500,
  },
  {
    sku: "BOOK-007",
    name: "The White Tiger by Aravind Adiga",
    description: "Man Booker Prize winning novel paperback.",
    categorySlug: "books",
    pricePaise: 29900,
  },

  // Sports (7)
  {
    sku: "SPRT-001",
    name: "Nivia Storm Football Size 5",
    description: "Moulded rubber football suitable for hard ground.",
    categorySlug: "sports",
    pricePaise: 49900,
  },
  {
    sku: "SPRT-002",
    name: "Yonex GR 303 Badminton Racquet",
    description: "Aluminum frame lightweight racquet with full cover.",
    categorySlug: "sports",
    pricePaise: 69900,
  },
  {
    sku: "SPRT-003",
    name: "Boldfit TPE Yoga Mat 6mm",
    description: "Anti-skid exercise mat with carrying strap.",
    categorySlug: "sports",
    pricePaise: 79900,
  },
  {
    sku: "SPRT-004",
    name: "SG Kashmir Willow Cricket Bat",
    description: "Full-size short handle cricket bat for leather ball.",
    categorySlug: "sports",
    pricePaise: 219900,
  },
  {
    sku: "SPRT-005",
    name: "Kore PVC 16kg Dumbbell Set",
    description: "Adjustable home gym dumbbell kit with rods and locks.",
    categorySlug: "sports",
    pricePaise: 129900,
  },
  {
    sku: "SPRT-006",
    name: "Cosco Championship Tennis Balls (3-Pack)",
    description: "Pressurized felt tennis balls for all court surfaces.",
    categorySlug: "sports",
    pricePaise: 35000,
  },
  {
    sku: "SPRT-007",
    name: "Strauss Adjustable Skipping Rope",
    description: "Ball-bearing steel cable jump rope for cardio workouts.",
    categorySlug: "sports",
    pricePaise: 29900,
    stockOverride: 0, // out of stock
  },

  // Toys (7)
  {
    sku: "TOYS-001",
    name: "Funskool Monopoly Classic India",
    description: "Classic property trading board game with Indian cities.",
    categorySlug: "toys",
    pricePaise: 89900,
  },
  {
    sku: "TOYS-002",
    name: "LEGO Classic Creative Brick Box",
    description: "484-piece building blocks set with storage box.",
    categorySlug: "toys",
    pricePaise: 249900,
  },
  {
    sku: "TOYS-003",
    name: "Hot Wheels 5-Car Gift Pack",
    description: "1:64 scale die-cast metal toy cars assortment.",
    categorySlug: "toys",
    pricePaise: 74900,
  },
  {
    sku: "TOYS-004",
    name: "Skillmatics Brain Games Flashcards",
    description: "Reusable educational puzzle cards for ages 6-10.",
    categorySlug: "toys",
    pricePaise: 44900,
  },
  {
    sku: "TOYS-005",
    name: "Einstein Box Science Experiment Kit",
    description: "40+ STEM chemistry and physics experiments for kids.",
    categorySlug: "toys",
    pricePaise: 79900,
  },
  {
    sku: "TOYS-006",
    name: "Uno Flip Card Game",
    description: "Double-sided deck family card game.",
    categorySlug: "toys",
    pricePaise: 24900,
  },
  {
    sku: "TOYS-007",
    name: "Webby Plush Teddy Bear 45cm",
    description: "Soft huggable stuffed toy in cream brown.",
    categorySlug: "toys",
    pricePaise: 59900,
  },
];

export interface SeededProduct {
  id: string;
  sku: string;
  categorySlug: string;
  pricePaise: number;
  stockQuantity: number;
  popularityWeight: number;
}

export async function seedCatalog(
  db: DbClient,
  rng: () => number,
): Promise<{ categoryCount: number; products: SeededProduct[] }> {
  const categoryMap = new Map<string, string>();

  for (const cat of SEED_CATEGORIES) {
    const record = await db.category.upsert({
      where: { slug: cat.slug },
      update: { name: cat.name },
      create: { name: cat.name, slug: cat.slug },
    });
    categoryMap.set(cat.slug, record.id);
  }

  const products: SeededProduct[] = [];
  const categoryRankCounter = new Map<string, number>();

  for (const tpl of PRODUCT_TEMPLATES) {
    const categoryId = categoryMap.get(tpl.categorySlug);
    if (!categoryId) {
      throw new Error(`Missing category for slug: ${tpl.categorySlug}`);
    }

    const rank = (categoryRankCounter.get(tpl.categorySlug) ?? 0) + 1;
    categoryRankCounter.set(tpl.categorySlug, rank);
    const popularityWeight = 1 / Math.pow(rank, 1.25);

    const sku = `SD-${tpl.sku}`;
    // Cost price between 40% and 80% of selling price
    const marginPct = 40 + Math.floor(rng() * 41); // 40..80
    const costPricePaise = Math.round((tpl.pricePaise * marginPct) / 100);
    const stockQuantity =
      tpl.stockOverride !== undefined
        ? tpl.stockOverride
        : randInt(rng, 25, 220);

    const product = await db.product.upsert({
      where: { sku },
      update: {
        name: tpl.name,
        description: tpl.description,
        categoryId,
        pricePaise: tpl.pricePaise,
        costPricePaise,
        stockQuantity,
        isActive: true,
      },
      create: {
        sku,
        name: tpl.name,
        description: tpl.description,
        categoryId,
        pricePaise: tpl.pricePaise,
        costPricePaise,
        stockQuantity,
        isActive: true,
      },
    });

    products.push({
      id: product.id,
      sku: product.sku,
      categorySlug: tpl.categorySlug,
      pricePaise: product.pricePaise,
      stockQuantity: product.stockQuantity,
      popularityWeight,
    });
  }

  return {
    categoryCount: SEED_CATEGORIES.length,
    products,
  };
}
