#!/usr/bin/env python3
"""Build the starting data for Tharunam Ops from the data pack.

Reads   data/ledger_lines.csv, data/invoices.csv, data/mch_price_list.md,
        source/pos-sales/SaleReport_01_10_26_to_31_10_26.xlsx (the godown's October transfer report)
Writes  supabase/seed/masters.sql   zones, brands, locations, billing entities, parties, vendors,
                                    items, unit conversions, price lists, count lists
        supabase/seed/history.sql   past vendor bills and godown transfers, status 'history'
                                    (kept for prices, drift and vendor checks; they move no stock)

Everything seeded from photos is marked unverified. Run:  python3 -I tools/build_seed.py
"""
import collections, csv, os, re, statistics, sys, uuid

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'data')
OUT = os.path.join(ROOT, 'supabase', 'seed')
NS = uuid.UUID('6f1c2a4e-1d1b-4b8e-9a51-7a3c0e7d9b11')


def uid(*parts):
    return str(uuid.uuid5(NS, '|'.join(str(p) for p in parts)))


def q(v):
    """SQL literal."""
    if v is None:
        return 'null'
    if isinstance(v, bool):
        return 'true' if v else 'false'
    if isinstance(v, (int, float)):
        return repr(v)
    if isinstance(v, (list, tuple)):
        return "array[" + ','.join(q(x) for x in v) + "]::text[]" if v else "'{}'::text[]"
    return "'" + str(v).replace("'", "''") + "'"


def norm(t):
    t = re.sub(r'[^a-z0-9ऀ-ॿ஀-௿]+', ' ', (t or '').lower()).strip()
    return t or None


def num(t):
    """'3 1/2' -> 3.5, '1/2' -> 0.5, '14?' -> 14, '13.11 per pc' -> 13.11, '' -> None."""
    t = (t or '').strip().replace(',', '')
    if not t:
        return None
    m = re.match(r'^(\d+)\s+(\d+)/(\d+)', t)
    if m:
        return int(m[1]) + int(m[2]) / int(m[3])
    m = re.match(r'^(\d+)/(\d+)', t)
    if m:
        return int(m[1]) / int(m[2])
    m = re.match(r'^-?\d+(\.\d+)?', t)
    return float(m[0]) if m else None


def paise(v):
    return None if v is None else int(round(v * 100))


UNIT_MAP = {
    'kgs': 'kg', 'kg': 'kg', 'kg?': 'kg', 'kg pkt': 'kg', 'nos': 'pcs', 'pcs': 'pcs', 'count': 'pcs', 'unit': 'pcs',
    'ltr': 'l', 'ltrs': 'l', 'l': 'l', 'pkt': 'pkt', 'pkt?': 'pkt', 'pac': 'pkt', 'pack': 'pkt', 'box': 'box',
    'btl': 'btl', 'bottle': 'btl', 'pet': 'btl', 'bunch': 'bunch', 'cs': 'case', 'gm': 'g', 'bulk': 'kg',
}


def unit_of(t):
    t = (t or '').strip().lower()
    if not t:
        return ''
    if t in UNIT_MAP:
        return UNIT_MAP[t]
    if t.startswith('3l pkt') or t == 'nos (3l)':
        return '3l pkt'
    if t.startswith('nos (500g)') or t == '500g':
        return '500g pkt'
    if t.startswith('cs'):
        return 'case'
    return t


# ---------------------------------------------------------------- organisation
ZONES = ['Kathipara', 'Avenue']
BRANDS = [  # name, short, franchise, royalty
    ('Madras Coffee House', 'MCH', True, 6), ('Mansukh', 'Mansukh', True, 5), ('Milkyway', 'Milkyway', True, 6),
    ('Juice World', 'Juice World', True, 3), ('Gun Momo', 'Gun Momo', True, 3), ('Jalapeño Bros', 'Jalapeno Bros', False, 0),
]
# name, type, zone, brand, site, aliases (text seen on bills and in the godown report)
LOCATIONS = [
    ('MCH Kathipara', 'shop', 'Kathipara', 'Madras Coffee House', None,
     ['MCH Kathipara', 'Madras Coffee House Kathipara', 'Vel Chakra - Kathipara Park']),
    ('Mansukh Chaats Kathipara', 'shop', 'Kathipara', 'Mansukh', None,
     ['Mansukh - Chat Kathipara', 'Mansuk Katthipara', 'Mansukh Kathipara', 'Mansukh Guindy', 'Mansukh-Guindy']),
    ('Mansukh Juice Kathipara', 'shop', 'Kathipara', 'Mansukh', None, ['Juice Kathipara', 'JUICE KATHIPARA', 'Mansukh - Juice Kathipara']),
    ('Milkyway Kathipara', 'shop', 'Kathipara', 'Milkyway', None, ['Milkyway - Kathipara', 'Milkyway Uptown']),
    ('MCH Avenue', 'shop', 'Avenue', 'Madras Coffee House', 'Avenue Centre Shop', ['MCH - Avenue Food Court', 'new Vel chakra - Avenue Food Mall']),
    ('Mansukh Avenue', 'shop', 'Avenue', 'Mansukh', 'Avenue Centre Shop', ['Mansukh - Avenue Food Court']),
    ('Milkyway Avenue', 'shop', 'Avenue', 'Milkyway', 'Avenue Centre Shop', ['Milkyway - Avenue Food Court']),
    ('Juice World Avenue', 'shop', 'Avenue', 'Juice World', 'Avenue Centre Shop', ['Juice World - Avenue Food Court']),
    ('Avenue Others', 'shop', 'Avenue', None, 'Avenue Centre Shop', ['Avenue - Others']),
    ('Gun Momo Avenue', 'shop', 'Avenue', 'Gun Momo', None, ['GUN MOMO - AVENUE']),
    ('Jalapeño Bros Avenue', 'shop', 'Avenue', 'Jalapeño Bros', None,
     ['Halapeno BROS - Avenue', 'Halapeno Bros Avenue Food Court', 'HALAPENO BROS AVENUE FOOD COURT KOVILAMPAKKAM', 'Jalapeno Bros Avenue']),
    ('Avenue staff kitchen', 'staff_kitchen', 'Avenue', None, None, ['Aveneue Staff - Food', 'Avenue Staff']),
    ('Kathipara Godown', 'godown', 'Kathipara', None, None, ['Godown', 'JS Ventures (guindy)', 'Kathipara Urban Square Bridge']),
    ('Home store (Saravanan)', 'home_store', 'Kathipara', None, None, ['Home store']),
]
LEDGER_LOC = {
    ('Kathipara', 'MCH'): 'MCH Kathipara', ('Kathipara', 'Mansukh Chaats'): 'Mansukh Chaats Kathipara',
    ('Kathipara', 'Mansukh Juice'): 'Mansukh Juice Kathipara', ('Kathipara', 'Milkyway'): 'Milkyway Kathipara',
    ('Avenue', 'MCH'): 'MCH Avenue', ('Avenue', 'Mansukh'): 'Mansukh Avenue', ('Avenue', 'Milkyway'): 'Milkyway Avenue',
    ('Avenue', 'Juice World'): 'Juice World Avenue', ('Avenue', 'Gun Momo'): 'Gun Momo Avenue',
    ('Avenue', 'Jalapeno Bros'): 'Jalapeño Bros Avenue', ('Avenue', 'Staff food'): 'Avenue staff kitchen',
    ('Godown', 'Godown'): 'Kathipara Godown',
}
ENTITIES = [  # name, gstin, approved, aliases
    ('Tharunam Business Solutions LLP', '33AAYFT2118E1Z5', True,
     ['Tharunam Business Solutions LLP (JS Ventures)', 'THARUNAM BUSINESS SOLUTIONS LLP (GSTIN 33AAYFT2118E1Z5)',
      'Tharunam Business Solutions LLP (Mansukh-Guindy)', 'Tharunam Foods', 'Tharunam']),
    ('J.S Ventures', '33AAPFJ3986K1ZP', False, ['JS Ventures (Do Not Use)', 'JS Ventures (Choolaimedu)', 'JS Ventures']),
    ('Vel Chakra Coffee Pvt Ltd', '33AAECV9442N1ZT', False,
     ['Vel Chakra Coffee Pvt Ltd - Madras Coffee House', 'Vel Chakra Coffee Private Limited']),
    ('New Vel Chakra Coffee Pvt Ltd', '33AAECV9442N3ZR', False, ['New Vel Chakra Coffee Private Limited']),
    ('Saravanan (MCH)', None, False, ['cash sale saravanan']),
]
# party name, type, location, aliases (names on the godown's invoices)
PARTIES = [
    ('MCH Kathipara', 'counter', 'MCH Kathipara', ['MCH Kathipara']),
    ('Mansukh Chaats Kathipara', 'counter', 'Mansukh Chaats Kathipara',
     ['Mansukh -  Chat Kathipara (Mansukh - Kathipara)', 'Mansukh -  Chat Kathipara (Mansukh - Kathiparapan)', 'Mansuk Katthipara']),
    ('Mansukh Juice Kathipara', 'counter', 'Mansukh Juice Kathipara', ['Mansukh - Juice Kathipara', 'Juice Kathipara']),
    ('Milkyway Kathipara', 'counter', 'Milkyway Kathipara', ['Milkyway - Kathipara']),
    ('MCH Avenue', 'counter', 'MCH Avenue', ['MCH - Avenue Food Court']),
    ('Mansukh Avenue', 'counter', 'Mansukh Avenue', ['Mansukh - Avenue Food Court']),
    ('Milkyway Avenue', 'counter', 'Milkyway Avenue', ['Milkyway - Avenue Food Court']),
    ('Juice World Avenue', 'counter', 'Juice World Avenue', ['Juice World - Avenue Food Court']),
    ('Avenue Others', 'counter', 'Avenue Others', ['Avenue - Others']),
    ('Gun Momo Avenue', 'counter', 'Gun Momo Avenue', ['GUN MOMO   - AVENUE']),
    ('Jalapeño Bros Avenue', 'counter', 'Jalapeño Bros Avenue', ['Halapeno BROS - Avenue']),
    ('MCH Kathipara staff', 'staff', 'MCH Kathipara', ['MCH Staff Kathipara']),
    ('Mansukh Chaats Kathipara staff', 'staff', 'Mansukh Chaats Kathipara', ['Manshuk - Staff Kathipara']),
    ('Mansukh Juice Kathipara staff', 'staff', 'Mansukh Juice Kathipara', ['JUICE - KATHIPARA STAFF']),
    ('Milkyway Kathipara staff', 'staff', 'Milkyway Kathipara', ['Milkyway - staff kathipara']),
    ('Avenue staff food', 'staff', 'Avenue staff kitchen', ['Aveneue Staff - Food']),
    ('Gun Momo Avenue staff', 'staff', 'Gun Momo Avenue', ['Gun  MOMO - STAFF']),
    ('Jalapeño Bros Avenue staff', 'staff', 'Jalapeño Bros Avenue',
     ['Halapeno BROS - Avenue Staff (Halpeno Bros -Avenue Staff)', 'Halapeno BROS - Avenue Staff', 'Halpeno Bros -Avenue Staff']),
    ('Mansukh Arcot Road', 'others', None, ['Mansukh -  Chat Arcot Road (Mansukh -Arcot Road)']),
    ('Border Parotta Avenue', 'others', None, ['Avenue - Border Parotta']),
]
# name, aliases, mode, cycle, bill_style, default entity, delivers_to, serves, internal
VENDORS = [
    ('Olivia Enterprises', [], 'account', 'monthly', 'printed', None, 'shop', 'Fruits; Kathipara MCH, Mansukh Juice', False),
    ('Nithya Milk Traders', ['Arogya'], 'account', 'weekly', 'qty_only_challan', 'Vel Chakra Coffee Pvt Ltd', 'shop', 'Milk, MCH Kathipara', False),
    ('Vethaa Foods', ['Vetha Milk', 'Vethaa Milk'], 'account', 'weekly', 'printed', None, 'shop', 'Full-cream milk 3 L cans; MCH both zones', False),
    ('A.S. Hospitality', [], 'account', '15d', 'printed', None, 'shop', 'MCH Kathipara', False),
    ('Cakes n More', ['Rajkumar', 'Cakes and More'], 'account', '15d', 'handwritten_estimate', None, 'shop', 'Bakery; MCH, Mansukh, Milkyway', False),
    ('SBA Parrys Bakers', ['SBA Parrys'], 'account', 'monthly', 'printed', None, 'shop', 'Bakery', False),
    ('Mini Samosa (Saravanan)', ['Mini Samosa'], 'account', 'weekly', 'handwritten_estimate', None, 'shop', 'Mini samosa', False),
    ('S.R. Traders', ['SR Traders', 'S R Traders'], 'account', '10d', 'printed', None, 'shop', 'Vegetables and fruit', False),
    ('J.S.M Trading and Co', ['JSM Trading', 'J.S.M Trading'], 'account', 'monthly', 'printed', 'Tharunam Business Solutions LLP', 'both', 'Frozen, syrups, sauces, cheese, fries', False),
    ('Melcan Food Venture', ['Melcan'], 'account', 'immediate', 'printed', None, 'shop', 'Milkyway, both zones', False),
    ('Flavourstec Kitchen', ['Flavourstec', 'Mansukh kitchen'], 'account', 'weekly', 'thermal', None, 'shop', 'Mansukh brand kitchen', False),
    ('Alandhur Bhai', ['Yousuf Store'], 'account', 'bill_to_bill', 'handwritten_estimate', None, 'godown', 'Provisions', False),
    ('Vipul', [], 'cash', 'monthly', 'handwritten_estimate', None, 'shop', None, False),
    ('Emjee Enterprises', ['Emjee', 'Winleaf'], 'account', '10d', 'printed', 'Saravanan (MCH)', 'shop', 'MCH tea', False),
    ('K.G Agency', ['KG Agency'], 'account', '15d', 'printed', None, 'godown', 'FMCG', False),
    ('Lintas Agencies', [], 'account', 'bill_to_bill', 'printed', None, 'godown', 'Maggi / FMCG', False),
    ('Gun Momo Kitchen (Old Touch Foods)', ['Old Touch Foods', 'Gun Momo Kitchen', 'gunmomo'], 'account', '15d', 'qty_only_challan', None, 'shop', 'Gun Momo brand items', False),
    ('Namma Bhoomi', [], 'cash', '15d', 'handwritten_estimate', None, 'shop', None, False),
    ('S.K.B', ['SKB'], 'account', 'monthly', 'printed', None, 'shop', None, False),
    ('Zomato Hyperpure', ['Hyperpure'], 'account', 'monthly', 'printed', 'Tharunam Business Solutions LLP', 'shop', 'Jalapeño Bros', False),
    ('SVS Traders (Chill Pop goli soda)', ['SVS Traders', 'Chill Pop'], 'account', 'monthly', 'printed', None, 'shop', 'Goli soda', False),
    ('A1 SKC Food Products Pvt Ltd', ['A1 SKC'], 'account', 'monthly', 'printed', 'Tharunam Business Solutions LLP', 'godown', 'Butter', False),
    ('Sakthivel Traders', [], 'account', 'monthly', 'printed', None, 'godown', 'Atta, palm oil', False),
    ('Kumaran Enterprises', [], 'account', 'monthly', 'printed', None, 'shop', 'Lemon tea', False),
    ("Juiceworld Fresh'n'Juicy Warehouse", ['Juiceworld Warehouse'], 'account', 'immediate', 'printed', 'Tharunam Business Solutions LLP', 'shop', 'Juice World franchisor warehouse', False),
    ('Chandra (Tamil credit account)', ['Chandra? credit account (Tamil handwritten)', 'Chandra'], 'account', 'monthly', 'handwritten_estimate', None, 'both', 'Groceries and packaging; running balance', False),
    ('J.S Ventures', ['JS Ventures'], 'account', 'monthly', 'internal', None, 'shop', "The godown's own invoices to shops", True),
]

# ---------------------------------------------------------------- items
CAT_WORDS = [
    ('staff_food', r'\b(masoor|soya chunk|curry masala)'),
    ('housekeeping', r'\b(mop|broom|colin|phenyl|harpic|vim|detergent|soap oil|scrub|dust ?bin|lizol|surf|floor clean)'),
    ('hygiene', r'\b(glove|head ?cap|apron|sanitizer|hair ?net)'),
    ('equipment', r'\b(filter|jug|knife|ladle|vessel|can opener|steel)'),
    ('serveware', r'\b(dabara|tumbler|tray steel)'),
    ('packaging', r'\b(cover|box|container|carry|bag|pet bottle|parcel|rubber band|newspaper|butter sheet|foil|wrap|lid|pouch|bowl)'),
    ('disposables', r'\b(cup|dona|plate|spoon|fork|stir|straw|tissue|tissuse|napkin|glass|tray|toothpick)'),
    ('dairy', r'\b(milk|curd|paneer|butter|cheese|cream|ghee|khoa|dahi|yogurt)'),
    ('beverage_raw', r'\b(tea|coffee|syrup|boost|horlicks|crush|soda|badam|rose milk|nannari|chocolate|sugar|twings|ice ?cream|tub|squash)'),
    ('bakery', r'\b(puff|bun|bread|biscuit|cake|rusk|brownie|donut|mousse|roll|pav|cookie)'),
    ('spices', r'\b(pepper|clove|elachi|cardamom|cinnamon|jeera|cumin|chilli powder|turmeric|coriander powder|masala|hing|ajwain|chat masala)'),
    ('provisions', r'\b(rice|dal|atta|maida|oil|salt|besan|rava|sooji|poha|vermicelli|noodle|maggi)'),
    ('produce', r'\b(onion|tomato|potato|lemon|coriander|mint|ginger|garlic|chilli|carrot|beans|cabbage|cucumber|beet|capsicum|palak|brinjal|'
                r'apple|banana|orange|mosambi|grape|pineapple|watermelon|papaya|pomegranate|mango|muskmelon|guava|kiwi|sweet ?corn|parsley|parcelly|leaf|leaves)'),
]
VENDOR_CAT = {'S.R. Traders': 'produce', 'Olivia Enterprises': 'produce', 'Cakes n More': 'bakery', 'SBA Parrys Bakers': 'bakery',
              'Vethaa Foods': 'dairy', 'Nithya Milk Traders': 'dairy', 'Flavourstec Kitchen': 'food', 'Mini Samosa (Saravanan)': 'food'}
SKIP_ITEM = re.compile(r'unreadable|illegible|^\?+$|^item \d+$|^unknown', re.I)


def guess_cat(name, vendor=None):
    n = name.lower()
    for cat, rx in CAT_WORDS:
        if re.search(rx, n):
            return cat
    return VENDOR_CAT.get(vendor, 'food')


def parse_price_list():
    rows, staff = [], False
    for line in open(os.path.join(DATA, 'mch_price_list.md'), encoding='utf-8'):
        if line.startswith('## Staff'):
            staff = True
        cells = [c.strip() for c in line.strip().strip('|').split('|')]
        if not line.startswith('|') or len(cells) < 4 or not re.match(r'^S?\d+$', cells[0]):
            continue
        if staff:
            rows.append(dict(name=cells[1], cat=None, price=float(cells[2]), unit=cells[3], staff=True))
        else:
            rows.append(dict(name=cells[1], cat=cells[2], price=float(cells[3]), unit=cells[4], staff=False))
    return rows


SHEET_CAT = {'beverage raw material': 'beverage_raw', 'food': 'food', 'disposables': 'disposables', 'housekeeping': 'housekeeping',
             'bakery': 'bakery', 'packaging': 'packaging', 'hygiene': 'hygiene', 'equipment': 'equipment', 'spices': 'spices',
             'provisions': 'provisions', 'serveware': 'serveware'}
STAFF_ONLY = {'rice': 'staff_food', 'masoor dal': 'staff_food', 'soya chunks': 'staff_food', 'curry masala': 'staff_food',
              'turmeric powder': 'spices', 'coriander powder': 'spices', 'roobini oil': 'provisions'}


def sheet_unit(u):
    """'250 g' -> ('250 g', 0.25, 'kg'); '1 kg (confirmed)' -> ('kg', 1, 'kg'); 'per piece?' -> ('', None, 'pcs')."""
    t = u.lower().replace('(confirmed)', '').strip()
    m = re.match(r'^(\d+(?:\.\d+)?)\s*(g|kg|l|ml)\??$', t)
    if m:
        n, unit = float(m[1]), m[2]
        if unit == 'g':
            return (f'{m[1]} g', n / 1000, 'kg') if n != 1000 else ('kg', 1, 'kg')
        if unit == 'ml':
            return (f'{m[1]} ml', n / 1000, 'l')
        return (unit if n == 1 else f'{m[1]} {unit}', n, unit)
    if t.startswith('per piece') or t.startswith('per set') or t.startswith('per sachet'):
        return ('', None, 'pcs')
    if t.startswith('per packet'):
        return ('', None, 'pkt')
    if t.startswith('per bottle'):
        return ('', None, 'btl')
    if t.startswith('per kg'):
        return ('', None, 'kg')
    return ('', None, None)


def read_godown():
    import openpyxl
    wb = openpyxl.load_workbook(os.path.join(ROOT, 'source', 'pos-sales', 'SaleReport_01_10_26_to_31_10_26.xlsx'), read_only=True)
    out = []
    for r in list(wb['Item Details'].iter_rows(values_only=True))[1:]:
        if not r or not r[2] or not r[3]:
            continue
        d, m, y = str(r[0]).split('/')
        out.append(dict(date=f'{y}-{m}-{d}', no=str(r[1]).strip(), party=r[2].strip(), item=str(r[3]).strip(),
                        qty=num(str(r[4])), unit=unit_of(r[5] or ''), price=float(r[6] or 0), amount=float(r[7] or 0)))
    return out


def main():
    ledger = list(csv.DictReader(open(os.path.join(DATA, 'ledger_lines.csv'), encoding='utf-8')))
    invoices = list(csv.DictReader(open(os.path.join(DATA, 'invoices.csv'), encoding='utf-8')))
    sheet = parse_price_list()
    godown = read_godown()

    vendor_by_alias = {}
    for v in VENDORS:
        for a in [v[0]] + v[1]:
            vendor_by_alias[norm(a)] = v[0]
    party_by_alias = {}
    for p in PARTIES:
        for a in [p[0]] + p[3]:
            party_by_alias[norm(a)] = p[0]

    # ---- items: one per normalised name; name, category and base unit by the most common evidence
    items = {}

    def add_item(name, cat=None, unit='', vendor=None, weight=1):
        k = norm(name)
        if not k or SKIP_ITEM.search(name.strip()):
            return None
        it = items.setdefault(k, dict(names=collections.Counter(), cats=collections.Counter(), units=collections.Counter(),
                                       fixed_cat=None, fixed_unit=None))
        it['names'][name.strip()] += weight
        it['cats'][cat or guess_cat(name, vendor)] += weight
        if unit:
            it['units'][unit] += weight
        return k

    for s in sheet:
        k = add_item(s['name'], weight=100)
        if s['staff']:
            items[k]['fixed_cat'] = items[k]['fixed_cat'] or STAFF_ONLY.get(k)
        else:
            items[k]['fixed_cat'] = SHEET_CAT.get(s['cat'].lower(), 'food')
        bu = sheet_unit(s['unit'])[2]
        if bu:
            items[k]['fixed_unit'] = items[k]['fixed_unit'] or bu
    for g in godown:
        add_item(g['item'], unit=g['unit'] if g['unit'] in ('kg', 'pcs', 'l', 'pkt', 'btl') else '')
    for x in ledger:
        u = unit_of(x['unit'])
        add_item(x['item'], unit=u if u in ('kg', 'pcs', 'l', 'pkt', 'btl', 'box', 'bunch') else '',
                 vendor=vendor_by_alias.get(norm(x['vendor'])))

    item_rows = []
    for k, it in items.items():
        name = it['names'].most_common(1)[0][0]
        cat = it['fixed_cat'] or it['cats'].most_common(1)[0][0]
        unit = it['fixed_unit'] or (it['units'].most_common(1)[0][0] if it['units'] else 'pcs')
        aliases = sorted({n for n in it['names'] if n != name})
        item_rows.append(dict(key=k, id=uid('item', k), name=name, cat=cat, unit=unit, aliases=aliases,
                              verified=k in {norm(s['name']) for s in sheet}))
    # unique display names (two different keys can share a display name only by accident of case)
    seen = set()
    for r in item_rows:
        while r['name'] in seen:
            r['name'] += ' '
        seen.add(r['name'])
    item_id = {r['key']: r['id'] for r in item_rows}
    item_unit = {r['key']: r['unit'] for r in item_rows}

    def iid(name):
        return item_id.get(norm(name))

    loc_id = {l[0]: uid('loc', l[0]) for l in LOCATIONS}
    party_id = {p[0]: uid('party', p[0]) for p in PARTIES}
    vend_id = {v[0]: uid('vendor', v[0]) for v in VENDORS}
    ent_id = {e[0]: uid('entity', e[0]) for e in ENTITIES}

    M = ['-- Generated by tools/build_seed.py from the data pack. Do not edit by hand: change the script and run it again.',
         '-- Everything here is starting data to confirm with the client (PRD §16).', 'begin;',
         "select set_config('app.reason', 'seed from data pack', true);"]
    for z in ZONES:
        M.append(f"insert into zones (id, name) values ({q(uid('zone', z))}, {q(z)}) on conflict (name) do nothing;")
    for b in BRANDS:
        M.append(f"insert into brands (id, name, short_name, franchise, royalty_pct, notes) values ({q(uid('brand', b[0]))}, {q(b[0])}, {q(b[1])}, "
                 f"{q(b[2])}, {b[3]}, 'royalty % from the P&L sheets; basis to confirm') on conflict (name) do nothing;")
    for l in LOCATIONS:
        M.append(f"insert into locations (id, name, type, zone_id, brand_id, site, aliases) values ({q(loc_id[l[0]])}, {q(l[0])}, {q(l[1])}, "
                 f"{q(uid('zone', l[2]))}, {q(uid('brand', l[3])) if l[3] else 'null'}, {q(l[4])}, {q(l[5])}) on conflict (name) do nothing;")
    for e in ENTITIES:
        M.append(f"insert into billing_entities (id, name, gstin, approved, aliases, notes) values ({q(ent_id[e[0]])}, {q(e[0])}, {q(e[1])}, "
                 f"{q(e[2])}, {q(e[3])}, {q(None if e[2] else 'Not approved until the partners confirm (PRD §16)')}) on conflict (name) do nothing;")
    for p in PARTIES:
        M.append(f"insert into parties (id, name, type, location_id, aliases, active) values ({q(party_id[p[0]])}, {q(p[0])}, {q(p[1])}, "
                 f"{q(loc_id[p[2]]) if p[2] else 'null'}, {q(p[3])}, {q(p[1] != 'others')}) on conflict (name) do nothing;")
    # storerooms can receive transfers too (same as 0012 does on a database that already has its places)
    M.append("insert into parties (name, type, location_id) select l.name, 'others', l.id from locations l "
             "where l.type in ('godown','home_store','central_kitchen') and not exists (select 1 from parties p where p.location_id = l.id) on conflict (name) do nothing;")
    for v in VENDORS:
        M.append(f"insert into vendors (id, name, aliases, mode, cycle, bill_style, default_billing_entity_id, delivers_to, serves, is_internal) values ("
                 f"{q(vend_id[v[0]])}, {q(v[0])}, {q(v[1])}, {q(v[2])}, {q(v[3])}, {q(v[4])}, {q(ent_id[v[5]]) if v[5] else 'null'}, "
                 f"{q(v[6])}, {q(v[7])}, {q(v[8])}) on conflict (name) do nothing;")
    for r in sorted(item_rows, key=lambda r: r['name'].lower()):
        M.append(f"insert into items (id, name, aliases, category, base_unit, verified) values ({q(r['id'])}, {q(r['name'])}, {q(r['aliases'])}, "
                 f"{q(r['cat'])}, {q(r['unit'])}, {q(r['verified'])}) on conflict (name) do nothing;")

    # ---- purchase price sheet (any vendor) and unit conversions it implies
    convs = set()
    for s in sheet:
        k = norm(s['name'])
        unit, factor, _ = sheet_unit(s['unit'])
        if unit and factor and item_unit.get(k) in ('kg', 'l') and unit not in ('kg', 'l'):
            convs.add((item_id[k], unit, factor))
        reason = f"MCH godown price sheet 11 Dec 2026, unit as written: {s['unit']}" + ('; staff lunch item' if s['staff'] else '')
        M.append(f"insert into price_purchase (vendor_id, item_id, unit, price_p, valid_from, reason) values (null, {q(item_id[k])}, {q(unit)}, "
                 f"{paise(s['price'])}, '2026-12-11', {q(reason)}) on conflict do nothing;")
    for c in sorted(convs):
        M.append(f"insert into unit_conversions (item_id, unit, factor) values ({q(c[0])}, {q(c[1])}, {c[2]}) on conflict do nothing;")

    # ---- transfer prices: the most used October godown price per item, for every party
    by_item = collections.defaultdict(collections.Counter)
    for g in godown:
        if iid(g['item']) and g['price'] > 0:
            by_item[iid(g['item'])][g['price']] += 1
    for i, c in sorted(by_item.items()):
        price, n = c.most_common(1)[0]
        others = sorted(p for p in c if p != price)
        reason = 'seeded from the October godown report (most used price) - confirm' + (f'; also billed at {others}' if others else '')
        M.append(f"insert into price_transfer (item_id, party_id, price_p, valid_from, reason) values ({q(i)}, null, {paise(price)}, '2026-12-01', "
                 f"{q(reason)}) on conflict do nothing;")

    # ---- count lists: each shop's top 12 items by spend, food first
    spend = collections.defaultdict(collections.Counter)
    for x in ledger:
        loc = LEDGER_LOC.get((x['zone'], x['shop_brand']))
        i = iid(x['item'])
        if loc and i and num(x['amount']):
            spend[loc][i] += num(x['amount'])
    for g in godown:
        p = party_by_alias.get(norm(g['party']))
        loc = next((pp[2] for pp in PARTIES if pp[0] == p and pp[1] == 'counter'), None)
        if loc and iid(g['item']):
            spend[loc][iid(g['item'])] += g['amount']
    for loc, c in sorted(spend.items()):
        for n, (i, _) in enumerate(c.most_common(12)):
            M.append(f"insert into count_lists (location_id, item_id, sort) values ({q(loc_id[loc])}, {q(i)}, {n}) on conflict do nothing;")
    M.append('commit;')

    # ---------------------------------------------------------------- history
    H = ['-- Generated by tools/build_seed.py. Past bills and godown transfers read from photos and the godown report.',
         "-- Status 'history': they feed prices, drift and vendor checks, never stock or food cost.", 'begin;',
         "select set_config('app.reason', 'history from data pack', true);"]
    inv_flags = {}
    for x in invoices:
        inv_flags[(x['drive_file_id'], x['invoice_no'], x['date'])] = x['flags']

    groups = collections.OrderedDict()
    for x in ledger:
        groups.setdefault((x['drive_file_id'], x['vendor'], x['invoice_no'], x['invoice_date'], x['part']), []).append(x)

    godown_nos = {g['no'] for g in godown}
    transfers = collections.OrderedDict()   # no -> dict(date, party, lines)
    nbills = nlines = 0
    for key, lines in groups.items():
        fid, vendor, no, date, part = key
        h = lines[0]
        vname = vendor_by_alias.get(norm(vendor))
        if vname == 'J.S Ventures':
            if no in godown_nos:
                continue
            p = party_by_alias.get(norm(h['billed_to_entity'])) or party_by_alias.get(norm(h['buyer_on_bill']))
            if not p:
                continue
            t = transfers.setdefault(no, dict(date=date, party=p, lines=[], note='from bill photo'))
            for x in lines:
                if iid(x['item']) and (num(x['qty']) or 0) > 0:
                    t['lines'].append((iid(x['item']), num(x['qty']), num(x['rate']) or 0))
            continue
        bid = uid('bill', *key)
        loc = LEDGER_LOC.get((h['zone'], h['shop_brand']))
        flags = h['flags'] or ''
        line_sum = sum(num(x['amount']) or 0 for x in lines)
        total = num(h['invoice_total'])
        tax = delivery = balance = 0
        if total is not None and abs(total - line_sum) > 1.5 and 'TOTAL MISMATCH' not in flags.upper():
            diff = total - line_sum
            if re.search(r'brought.forward|b/f|o\.b\.|opening balance|running balance', flags, re.I):
                balance, total = total, line_sum
            else:
                m = re.search(r'delivery(?: charge)?\s*(?:rs\.?\s*)?(\d+(?:\.\d+)?)', flags, re.I)
                if m and float(m[1]) <= diff + 1:
                    delivery = float(m[1])
                if re.search(r'gst|tax|cgst', flags, re.I):
                    tax = diff - delivery
        ent = h['billed_to_entity'] or None
        H.append(f"insert into purchase_bills (id, vendor_id, vendor_text, billed_to_text, location_id, bill_no, bill_date, mode, printed_total_p, "
                 f"tax_total_p, delivery_p, printed_balance_p, source, status, review_note, drive_file_id, created_at) values ({q(bid)}, "
                 f"{q(vend_id[vname]) if vname else 'null'}, {q(vendor)}, {q(ent)}, {q(loc_id[loc]) if loc else 'null'}, {q(no or None)}, "
                 f"{q(date or None)}, {q('cash' if 'CASH' in h['bill_mode'].upper() else 'credit')}, {q(paise(total))}, {paise(tax) or 0}, "
                 f"{paise(delivery) or 0}, {q(paise(balance) if balance else None)}, 'history', 'history', {q(flags[:2000] or None)}, {q(fid)}, "
                 f"{q((date or '2026-12-14') + ' 12:00+05:30')});")
        nbills += 1
        for n, x in enumerate(lines, 1):
            u = unit_of(x['unit'])
            k = norm(x['item'])
            factor = 1
            if k in item_unit and u and u != item_unit[k]:
                m = re.match(r'^(\d+(?:\.\d+)?)\s*(l|g|kg|ml)\b', u)
                if m and item_unit[k] in ('l', 'kg'):
                    factor = float(m[1]) / (1000 if m[2] in ('g', 'ml') else 1)
            gst = num(x['gst_pct'])
            H.append(f"insert into purchase_bill_lines (bill_id, line_no, item_id, item_text, unit, factor, qty, rate_p, amount_p, gst_pct) values ("
                     f"{q(bid)}, {n}, {q(item_id.get(k))}, {q(x['item'])}, {q(u)}, {factor}, {q(num(x['qty']))}, {q(paise(num(x['rate'])))}, "
                     f"{q(paise(num(x['amount'])))}, {gst if gst is not None and 0 <= gst <= 28 else 0});")
            nlines += 1

    for g in godown:
        p = party_by_alias.get(norm(g['party']))
        if not p:
            print('unknown party', g['party'], file=sys.stderr)
            continue
        t = transfers.setdefault(g['no'], dict(date=g['date'], party=p, lines=[], note='October godown report'))
        if iid(g['item']) and (g['qty'] or 0) > 0:
            t['lines'].append((iid(g['item']), g['qty'], g['price']))
    godown_loc = loc_id['Kathipara Godown']
    for no, t in transfers.items():
        if not t['lines']:
            continue
        tid = uid('transfer', no)
        H.append(f"insert into transfers (id, from_location_id, party_id, transfer_no, transfer_date, status, note, created_at) values ({q(tid)}, "
                 f"{q(godown_loc)}, {q(party_id[t['party']])}, {q(no)}, {q(t['date'])}, 'history', {q(t['note'])}, {q(t['date'] + ' 12:00+05:30')}) "
                 f"on conflict do nothing;")
        for i, qty, price in t['lines']:
            H.append(f"insert into transfer_lines (transfer_id, item_id, qty, price_p, qty_received) values ({q(tid)}, {q(i)}, {qty}, {paise(price)}, {qty});")
    H.append('-- run the bill checks so the history carries its flags (owner board, drift, vendor scorecard)')
    H.append('select count(check_bill(id)) from purchase_bills;')
    H.append('commit;')

    os.makedirs(OUT, exist_ok=True)
    open(os.path.join(OUT, 'masters.sql'), 'w', encoding='utf-8').write('\n'.join(M) + '\n')
    open(os.path.join(OUT, 'history.sql'), 'w', encoding='utf-8').write('\n'.join(H) + '\n')
    print(f'items {len(item_rows)}, bills {nbills}, bill lines {nlines}, transfers {sum(1 for t in transfers.values() if t["lines"])}')


if __name__ == '__main__':
    main()
