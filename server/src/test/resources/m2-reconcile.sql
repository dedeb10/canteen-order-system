SELECT m.id, m.occupied, COALESCE(x.qty,0) AS expected
FROM menu_item m LEFT JOIN (
  SELECT i.menu_item_id, SUM(i.qty) AS qty
  FROM order_item i JOIN orders o ON o.id=i.order_id
  WHERE o.state <> 'CANCELLED' GROUP BY i.menu_item_id
) x ON x.menu_item_id=m.id
WHERE m.occupied <> COALESCE(x.qty,0);

SELECT s.id, s.occupied, COALESCE(x.qty,0) AS expected
FROM pickup_slot s LEFT JOIN (
  SELECT o.slot_id, SUM(i.qty) AS qty
  FROM orders o JOIN order_item i ON i.order_id=o.id
  WHERE o.state <> 'CANCELLED' GROUP BY o.slot_id
) x ON x.slot_id=s.id
WHERE s.occupied <> COALESCE(x.qty,0);

SELECT i.id
FROM order_item i JOIN orders o ON o.id=i.order_id
LEFT JOIN batch_item a ON a.order_item_id=i.id
GROUP BY i.id,i.qty,o.state
HAVING COALESCE(SUM(a.qty),0) <> i.qty
    OR COALESCE(SUM(IF(a.released_at IS NULL,a.qty,0)),0)
       <> IF(o.state='CANCELLED',0,i.qty);

SELECT b.id
FROM prep_batch b LEFT JOIN batch_item a
  ON a.batch_id=b.id AND a.released_at IS NULL
GROUP BY b.id,b.capacity,b.state
HAVING COALESCE(SUM(a.qty),0) > b.capacity
    OR (b.state='CLOSED') <> (COALESCE(SUM(a.qty),0)=0);

SELECT a.id, b.id
FROM prep_batch a JOIN prep_batch b
  ON a.station_id=b.station_id AND a.service_date=b.service_date AND a.id<b.id
 AND a.plan_start<b.plan_end AND b.plan_start<a.plan_end
WHERE a.state<>'CLOSED' AND b.state<>'CLOSED';

SELECT actor_id, operation FROM command_record
WHERE result_id IS NULL OR response_json IS NULL;
