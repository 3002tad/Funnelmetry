"""Run the cohort oracle against synthetic edge cases without a DB server."""
from pathlib import Path
import sqlite3
import unittest


ORACLE = Path(__file__).with_name("demo-a04-cohort-check.sql")


class OrderedCartCohortTest(unittest.TestCase):
    def test_matches_same_cart_and_dataset_before_deduplicating_sessions(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
            ATTACH DATABASE ':memory:' AS funnelmetry_demo;
            CREATE TABLE funnelmetry_demo.browser_events (
                dataset_id TEXT, session_id TEXT, event_type TEXT, occurred_at INTEGER
            );
            CREATE TABLE funnelmetry_demo.cart_links (
                dataset_id TEXT, cart_id TEXT, session_id TEXT, occurred_at INTEGER
            );
            CREATE TABLE funnelmetry_demo.cart_changes (
                dataset_id TEXT, cart_id TEXT, change_type TEXT, before_quantity INTEGER,
                after_quantity INTEGER, change_at INTEGER
            );
            CREATE TABLE funnelmetry_demo.orders (
                dataset_id TEXT, cart_id TEXT, reference_state TEXT, created_at INTEGER
            );
        """)
        search_times = {
            "valid": 1, "other_cart": 1, "link_only": 1, "late_search": 4,
            "early_order": 1, "increase_only": 1, "ambiguous": 1,
            "different_dataset": 1, "off_order": 1,
        }
        db.executemany(
            "INSERT INTO funnelmetry_demo.browser_events VALUES (?, ?, ?, ?)",
            [("demo", session, "behavior.search_query_submitted", at)
             for session, at in search_times.items()],
        )
        db.executemany(
            "INSERT INTO funnelmetry_demo.cart_links VALUES (?, ?, ?, ?)",
            [("demo", session, session, 5) for session in search_times]
            + [("demo", "valid", "valid", 7), ("demo", "second", "other_cart", 5),
               ("other", "different_dataset", "different_dataset", 5),
               ("demo", "ambiguous", "someone_else", 6)],
        )
        db.executemany(
            "INSERT INTO funnelmetry_demo.cart_changes VALUES (?, ?, ?, ?, ?, ?)",
            [("demo", cart, "ADD", 0, 1, at) for cart, at in
             [("valid", 2), ("valid", 3), ("other_cart", 2), ("late_search", 2),
              ("early_order", 4), ("ambiguous", 2), ("off_order", 2)]]
            + [("other", "different_dataset", "ADD", 0, 1, 2),
               ("demo", "increase_only", "ADD", 1, 2, 2)],
        )
        db.executemany(
            "INSERT INTO funnelmetry_demo.orders VALUES (?, ?, ?, ?)",
            [("demo", "valid", "ON", 6), ("demo", "valid", "ON", 7),
             ("demo", "second", "ON", 6), ("demo", "early_order", "ON", 3),
             ("demo", "ambiguous", "ON", 6), ("demo", "off_order", "OFF", 6)],
        )

        counts = db.execute(ORACLE.read_text(encoding="utf-8")).fetchone()

        self.assertEqual(counts, (9, 4, 1))


if __name__ == "__main__":
    unittest.main()
