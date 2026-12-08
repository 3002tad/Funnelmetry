"""Execute the recipe's ranking SELECT against bounded grouped fixtures."""
import sqlite3
import unittest
from pathlib import Path

class RecipeRanks(unittest.TestCase):
    def ranked(self, rows):
        recipe=(Path(__file__).with_name('checkout-gap-recipe.sql')).read_text()
        select='SELECT utm_source,'+recipe.rsplit('\nSELECT utm_source,',1)[1]
        with sqlite3.connect(':memory:') as db:
            db.row_factory=sqlite3.Row
            db.execute('CREATE TABLE grouped(utm_source,checkout_sessions,awaiting_horizon_sessions,missing_cart_link_sessions,linked_no_order_sessions,with_order_sessions,rate_denominator_sessions,linked_no_order_rate)')
            db.executemany('INSERT INTO grouped VALUES(?,?,?,?,?,?,?,?)',rows)
            return [dict(row) for row in db.execute(select)]

    def test_distinct_ranking_criteria(self):
        rows=self.ranked([('tiktok',78,0,7,28,43,71,100*28/71),('facebook',102,0,5,28,69,97,100*28/97)])
        by_source={r['utm_source']:r for r in rows}
        self.assertEqual(by_source['tiktok']['rank_by_rate'],1)
        self.assertEqual(by_source['facebook']['rank_by_checkout_count'],1)
        self.assertEqual(by_source['facebook']['rank_by_no_order_count'],1)
        self.assertEqual(by_source['tiktok']['rank_by_no_order_count'],1)

    def test_null_empty_zero_denominator_and_ties(self):
        rows=self.ranked([(None,10,0,0,5,5,10,50),('',20,0,0,10,10,20,50),('unknown',1,0,1,0,0,0,None)])
        self.assertEqual({r['utm_source'] for r in rows},{None,'','unknown'})
        self.assertEqual([r['rank_by_rate'] for r in rows if r['utm_source']!='unknown'],[1,1])
        self.assertIsNone(next(r for r in rows if r['utm_source']=='unknown')['rank_by_rate'])

    def test_rounding_does_not_create_false_rank_tie(self):
        rows=self.ranked([('a',10,0,0,1,9,10,33.331),('b',10,0,0,1,9,10,33.334)])
        self.assertEqual(rows[0]['linked_no_order_pct'],rows[1]['linked_no_order_pct'])
        self.assertEqual({r['rank_by_rate'] for r in rows},{1,2})

if __name__=='__main__':unittest.main()
