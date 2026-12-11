"""Offline contract checks for derived guide updates; no API/embedding calls."""
import hashlib
import importlib.util
import json
from pathlib import Path
import unittest
from unittest.mock import patch

BASE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("demo_kb", BASE / "publish-demo-kb.py")
kb = importlib.util.module_from_spec(spec)
spec.loader.exec_module(kb)


class GuideReviewTest(unittest.TestCase):
    def test_row_quality_and_source_status_do_not_claim_other_lifecycle_scopes(self):
        self.assertIn("orders.status='pending'", self.content)
        self.assertIn("It does not prove that payment", self.content)
        self.assertIn("they were not checked", self.content)
        self.assertIn("does not contradict READY_FOR_DEMO", self.content)
        self.assertIn("only when the applicable coverage/release evidence was actually read", self.content)

    def test_retention_keeps_current_and_newest_previous_demo_only(self):
        spaces=[{'name':'funnelmetry-demo-old','id':1}, {'name':'funnelmetry-demo-previous','id':2}, {'name':'unrelated','id':9}]
        deleted,kept=kb.demo_space_retention(spaces,'funnelmetry-demo-new',2)
        self.assertEqual(deleted,['funnelmetry-demo-old'])
        self.assertEqual(kept,['funnelmetry-demo-new','funnelmetry-demo-previous'])
        self.assertEqual(kb.demo_space_retention(spaces,'funnelmetry-demo-new',1)[0],['funnelmetry-demo-old','funnelmetry-demo-previous'])

    @classmethod
    def setUpClass(cls):
        version = kb.RELEASE.split("@", 1)[1]
        cls.raw = (BASE / f"demo-semantic-v{version}.json").read_bytes().replace(b"\r\n", b"\n")
        cls.definition = json.loads(cls.raw)
        cls.assets = {a["view"]: a for a in cls.definition["assets"]}
        cls.content = kb.guide(cls.definition)

    def test_semantic_definition_is_unchanged_and_explanatory_revision_is_separate(self):
        self.assertEqual(hashlib.sha256(self.raw).hexdigest(), kb.DEFINITION_SHA)
        self.assertEqual(self.definition["release_id"], kb.RELEASE)
        self.assertIn("Derived guide revision: " + kb.GUIDE_REVISION, self.content)
        self.assertNotEqual(hashlib.sha256(self.content.encode()).hexdigest()[:12], "d821d54d2d5d")
        self.assertEqual(self.content, kb.guide(self.definition))

    def test_alias_clarifications_match_pinned_schema_not_invented_columns(self):
        self.assertIn("started_at", self.assets["funnelmetry_demo.sessions"]["fields"])
        self.assertNotIn("session_start", self.assets["funnelmetry_demo.sessions"]["fields"])
        lines = self.assets["funnelmetry_demo.order_lines"]
        self.assertEqual(lines["grain"], ["dataset_id", "order_id", "line_id"])
        self.assertNotIn("order_line_id", lines["fields"])
        self.assertNotIn("session_id", self.assets["funnelmetry_demo.orders"]["fields"])
        self.assertIn("not session_start", self.content)
        self.assertIn("order_line_id is not a published column", self.content)

    def test_money_explanation_matches_measures_without_inventing_scale(self):
        money = [m for m in self.definition["measures"] if m["unit"] == "minor currency units"]
        self.assertEqual(len(money), 3)
        self.assertTrue(all("group by currency" in m["expression"] for m in money))
        self.assertIn("does not declare a universal divide-by-100 rule", self.content)
        self.assertIn("CAPTURED and REFUNDED are distinct measures", self.content)

    def test_guide_keeps_all_bindings_but_not_runtime_tool_instructions(self):
        for asset in self.definition["assets"]:
            self.assertIn(asset["view"], self.content)
            for field in asset["fields"]:
                self.assertIn(field, self.content)
        self.assertIn("does not establish a count of independent documents", self.content)
        self.assertNotIn("sql_result_frame(", self.content)
        self.assertNotIn("output_path(", self.content)

    def test_rendering_needs_neither_live_release_read_nor_network(self):
        with patch.object(kb, "read_release", side_effect=AssertionError("No DB")), patch.object(
            kb, "request", side_effect=AssertionError("No API")
        ):
            self.assertEqual(self.content, kb.guide(self.definition))

    def test_cart_enum_json_keys_and_dataset_scoped_catalog_joins(self):
        cart = self.assets["funnelmetry_demo.cart_changes"]
        self.assertIn("product_key", cart["fields"])
        self.assertIn("variant_key", cart["fields"])
        self.assertEqual(cart["enums"]["change_type"], ["ADD", "DECREASE", "DELETE"])
        self.assertIn("data.product_id", self.content)
        self.assertIn("not a distinct cart", self.content)
        relationships = [r for r in self.definition["relationships"] if r["to"] == "catalog_products"]
        self.assertEqual({r["from"] for r in relationships}, {"cart_changes", "order_lines"})
        self.assertTrue(all("dataset_id" in r["keys"] for r in relationships))
        self.assertIn("not an ordered conversion cohort", self.content)

    def test_rates_and_calendar_comparisons_are_explained_without_certifying_conversion(self):
        self.assertIn("not an add-to-cart rate", self.content)
        self.assertIn("not sequential conversion", self.content)
        self.assertIn("strftime %U", self.content)
        self.assertIn("not significance tests", self.content)

    def test_checkout_proxy_keeps_missing_links_horizon_and_ranks_separate(self):
        self.assertIn('Missing linkage is not observed abandonment', self.content)
        self.assertIn('mature linked checkout sessions', self.content)
        self.assertIn('observed-through cutoff', self.content)
        self.assertIn('separate SQL ranks', self.content)
        self.assertIn('without publishing an official metric', self.content)

    def test_synthetic_ordered_cohort_uses_explicit_cart_bindings_and_mutation_time(self):
        cart = self.assets["funnelmetry_demo.cart_changes"]
        self.assertNotIn("session_id", cart["fields"])
        bindings = {
            relation["to"]: relation
            for relation in self.definition["relationships"]
            if relation["from"] == "cart_links"
        }
        for view in ("cart_changes", "orders"):
            self.assertEqual(bindings[view]["keys"], ["dataset_id", "cart_id"])
            self.assertIn("Synthetic exploration", bindings[view]["safe_aggregation"])
        self.assertIn("the link may be recorded after it", self.content)
        self.assertIn("ADD with before_quantity=0 and after_quantity>0", self.content)
        self.assertIn("precedes order creation on the same bound cart", self.content)
        self.assertIn("synthetic readiness and continuity of observed sources", self.content)

    def test_observed_overlap_and_synthetic_dates_have_distinct_sources(self):
        overlap = self.assets["funnelmetry_demo.gap_overlap_status"]
        self.assertEqual(overlap["id"], "asset.demo.gap_overlap_status@1.0.1")
        self.assertIn("counts observed browser events by occurred_at", overlap["limitation"])
        self.assertIn("does not compare the historical and gap synthetic datasets", self.content)
        for d in self.definition["datasets"]:
            self.assertIn(f'{d["dataset_id"]}: [{d["start"]}, {d["end_exclusive"]})', self.content)


if __name__ == "__main__":
    unittest.main()
