SELECT `ndx`, `name`, `score`, `created`
FROM `rg_fr_hallOfFame`
ORDER BY `ndx` DESC
LIMIT :limit
