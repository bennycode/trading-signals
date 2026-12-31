-- The strategy names each holding with its currency now. Until then every one of them was quoted in dollars.
-- `json()` is needed because some versions of SQLite store what a subquery returns as a string.
UPDATE `strategies`
SET `config` = json_set(`config`, '$.symbols', json((
	SELECT json_group_array(CASE WHEN instr(`value`, '/') THEN `value` ELSE `value` || '/USD' END)
	FROM json_each(`strategies`.`config`, '$.symbols')
)))
WHERE `strategyName` = '@typedtrader/strategy-atr-trail';
--> statement-breakpoint
UPDATE `strategies`
SET `state` = json_set(`state`, '$.stops', json((
	SELECT json_group_object(CASE WHEN instr(`key`, '/') THEN `key` ELSE `key` || '/USD' END, `value`)
	FROM json_each(`strategies`.`state`, '$.stops')
)))
WHERE `strategyName` = '@typedtrader/strategy-atr-trail' AND `state` IS NOT NULL;
