-- DataPilot Phase 13C.3 — Deterministic Synthetic E-Commerce Seed Data
-- Covers 14 months (2025-11 through 2026-12), 60 customers, 6 categories,
-- 24 products, 260 orders, ~520 order items, payments, and returns.

TRUNCATE TABLE
    public.returns,
    public.payments,
    public.order_items,
    public.orders,
    public.customers,
    public.products,
    public.categories,
    public.internal_audit_notes
RESTART IDENTITY CASCADE;

INSERT INTO public.categories (category_id, name, description) VALUES
    (1, 'Electronics', 'Audio, accessories, and smart devices'),
    (2, 'Home & Kitchen', 'Everyday kitchenware and home essentials'),
    (3, 'Apparel', 'Outerwear, basics, and footwear'),
    (4, 'Fitness', 'Training gear and recovery equipment'),
    (5, 'Books', 'Technical, design, and business publications'),
    (6, 'Office', 'Desk ergonomics and productivity supplies');

INSERT INTO public.products (product_id, category_id, sku, name, unit_price_usd, cost_usd, is_active) VALUES
    (1,  1, 'EL-001', 'Noise-Cancelling Headphones', 199.00, 92.00, TRUE),
    (2,  1, 'EL-002', 'USB-C Mechanical Keyboard',   129.00, 58.00, TRUE),
    (3,  1, 'EL-003', '4K Webcam Pro',               149.00, 68.00, TRUE),
    (4,  1, 'EL-004', 'Portable SSD 1TB',            119.00, 54.00, TRUE),
    (5,  2, 'HK-001', 'Cast Iron Skillet',            64.00, 26.00, TRUE),
    (6,  2, 'HK-002', 'Pour-Over Coffee Kettle',      54.00, 22.00, TRUE),
    (7,  2, 'HK-003', 'Chef Knife 8-Inch',            89.00, 35.00, TRUE),
    (8,  2, 'HK-004', 'Insulated Food Storage Set',   44.00, 18.00, TRUE),
    (9,  3, 'AP-001', 'Merino Wool Sweater',         110.00, 48.00, TRUE),
    (10, 3, 'AP-002', 'All-Weather Shell Jacket',    165.00, 74.00, TRUE),
    (11, 3, 'AP-003', 'Everyday Canvas Sneakers',     78.00, 31.00, TRUE),
    (12, 3, 'AP-004', 'Cotton Chinos',                68.00, 27.00, TRUE),
    (13, 4, 'FT-001', 'Adjustable Dumbbell Pair',    249.00, 118.00, TRUE),
    (14, 4, 'FT-002', 'Cork Yoga Mat',                58.00, 24.00, TRUE),
    (15, 4, 'FT-003', 'Resistance Band Kit',          36.00, 12.00, TRUE),
    (16, 4, 'FT-004', 'Foam Recovery Roller',         42.00, 15.00, TRUE),
    (17, 5, 'BK-001', 'Designing Data Systems',       48.00, 16.00, TRUE),
    (18, 5, 'BK-002', 'Practical SQL Patterns',       44.00, 15.00, TRUE),
    (19, 5, 'BK-003', 'Product Analytics Handbook',   52.00, 18.00, TRUE),
    (20, 5, 'BK-004', 'Clean Interface Architecture', 46.00, 15.00, TRUE),
    (21, 6, 'OF-001', 'Ergonomic Monitor Stand',      94.00, 41.00, TRUE),
    (22, 6, 'OF-002', 'LED Desk Task Lamp',           72.00, 29.00, TRUE),
    (23, 6, 'OF-003', 'Leather Desk Mat',             49.00, 19.00, TRUE),
    (24, 6, 'OF-004', 'Aluminum Laptop Riser',        56.00, 22.00, TRUE);

-- 60 deterministic synthetic customers across 6 countries and 3 segments
INSERT INTO public.customers (customer_id, full_name, email, country, segment, signup_date)
SELECT
    gs,
    'Customer ' || LPAD(gs::text, 3, '0'),
    'customer' || gs || '@example-shop.test',
    (ARRAY['USA', 'Canada', 'United Kingdom', 'Germany', 'India', 'Australia'])[((gs - 1) % 6) + 1],
    CASE
        WHEN gs % 5 = 0 THEN 'enterprise'
        WHEN gs % 3 = 0 THEN 'smb'
        ELSE 'consumer'
    END,
    DATE '2025-06-01' + ((gs * 5) % 150)
FROM generate_series(1, 60) AS gs;

-- 260 orders across 14 months (2025-11-01 .. 2026-12-20); customers 1..42 repeat frequently
INSERT INTO public.orders (order_id, customer_id, order_date, status, shipping_country, total_usd)
SELECT
    gs AS order_id,
    CASE
        WHEN gs <= 180 THEN ((gs * 7) % 30) + 1       -- heavy repeat buyers
        ELSE ((gs * 3) % 60) + 1                      -- broader buyer base
    END AS customer_id,
    TIMESTAMPTZ '2025-11-01 09:00:00+00'
        + ((gs - 1) * INTERVAL '40 hours')
        + (((gs * 13) % 180) * INTERVAL '1 minute') AS order_date,
    CASE
        WHEN gs % 20 = 0 THEN 'cancelled'
        WHEN gs % 15 = 0 THEN 'refunded'
        WHEN gs % 12 = 0 THEN 'processing'
        WHEN gs % 5  = 0 THEN 'shipped'
        ELSE 'completed'
    END AS status,
    (ARRAY['USA', 'Canada', 'United Kingdom', 'Germany', 'India', 'Australia'])[(((CASE WHEN gs <= 180 THEN ((gs * 7) % 30) + 1 ELSE ((gs * 3) % 60) + 1 END) - 1) % 6) + 1],
    0.00
FROM generate_series(1, 260) AS gs;

-- Primary item per order (all 260 orders)
INSERT INTO public.order_items (order_id, product_id, quantity, unit_price_usd, line_total_usd)
SELECT
    o.order_id,
    ((o.order_id * 5) % 24) + 1 AS product_id,
    ((o.order_id * 3) % 3) + 1 AS quantity,
    p.unit_price_usd,
    (((o.order_id * 3) % 3) + 1) * p.unit_price_usd
FROM public.orders o
JOIN public.products p ON p.product_id = ((o.order_id * 5) % 24) + 1;

-- Second item on ~65% of orders
INSERT INTO public.order_items (order_id, product_id, quantity, unit_price_usd, line_total_usd)
SELECT
    o.order_id,
    ((o.order_id * 11 + 3) % 24) + 1 AS product_id,
    (o.order_id % 2) + 1 AS quantity,
    p.unit_price_usd,
    ((o.order_id % 2) + 1) * p.unit_price_usd
FROM public.orders o
JOIN public.products p ON p.product_id = ((o.order_id * 11 + 3) % 24) + 1
WHERE o.order_id % 3 <> 0;

-- Third item on every 5th order
INSERT INTO public.order_items (order_id, product_id, quantity, unit_price_usd, line_total_usd)
SELECT
    o.order_id,
    ((o.order_id * 7 + 9) % 24) + 1 AS product_id,
    1 AS quantity,
    p.unit_price_usd,
    p.unit_price_usd
FROM public.orders o
JOIN public.products p ON p.product_id = ((o.order_id * 7 + 9) % 24) + 1
WHERE o.order_id % 5 = 0;

-- Recompute accurate order totals from line items
UPDATE public.orders o
SET total_usd = sub.order_total
FROM (
    SELECT order_id, ROUND(SUM(line_total_usd), 2) AS order_total
    FROM public.order_items
    GROUP BY order_id
) sub
WHERE o.order_id = sub.order_id;

-- Payments matching order status
INSERT INTO public.payments (order_id, paid_at, method, amount_usd, status)
SELECT
    o.order_id,
    o.order_date + INTERVAL '15 minutes',
    (ARRAY['card', 'bank_transfer', 'wallet'])[(o.order_id % 3) + 1],
    o.total_usd,
    CASE o.status
        WHEN 'cancelled'  THEN 'failed'
        WHEN 'refunded'   THEN 'refunded'
        WHEN 'processing' THEN 'pending'
        ELSE 'succeeded'
    END
FROM public.orders o;

-- Returns for refunded orders plus a subset of completed/shipped orders
INSERT INTO public.returns (order_id, order_item_id, returned_at, reason, refund_usd, status)
SELECT DISTINCT ON (o.order_id)
    o.order_id,
    oi.order_item_id,
    o.order_date + INTERVAL '6 days',
    (ARRAY['damaged', 'wrong_item', 'size_issue', 'changed_mind', 'late_delivery'])[(o.order_id % 5) + 1],
    CASE WHEN o.status = 'refunded' THEN o.total_usd ELSE oi.line_total_usd END,
    CASE
        WHEN o.status = 'refunded' THEN 'approved'
        WHEN o.order_id % 11 = 0 THEN 'requested'
        ELSE 'rejected'
    END
FROM public.orders o
JOIN public.order_items oi ON oi.order_id = o.order_id
WHERE o.status = 'refunded' OR (o.status IN ('completed', 'shipped') AND o.order_id % 13 = 0)
ORDER BY o.order_id, oi.order_item_id;

-- Restricted row that DataPilot's read-only user must NOT access
INSERT INTO public.internal_audit_notes (secret_note) VALUES
    ('RESTRICTED-TEST-SECRET-DO-NOT-EXPOSE');

-- Sync identity sequences after explicit IDs
SELECT setval(pg_get_serial_sequence('public.categories', 'category_id'), (SELECT MAX(category_id) FROM public.categories));
SELECT setval(pg_get_serial_sequence('public.products', 'product_id'), (SELECT MAX(product_id) FROM public.products));
SELECT setval(pg_get_serial_sequence('public.customers', 'customer_id'), (SELECT MAX(customer_id) FROM public.customers));
SELECT setval(pg_get_serial_sequence('public.orders', 'order_id'), (SELECT MAX(order_id) FROM public.orders));
SELECT setval(pg_get_serial_sequence('public.order_items', 'order_item_id'), (SELECT MAX(order_item_id) FROM public.order_items));
SELECT setval(pg_get_serial_sequence('public.payments', 'payment_id'), (SELECT MAX(payment_id) FROM public.payments));
SELECT setval(pg_get_serial_sequence('public.returns', 'return_id'), (SELECT MAX(return_id) FROM public.returns));
