begin;

select plan(2);

select is_empty(
  $$select target_face_id
    from (
      select s.target_face_id,
        array_agg(row(r.radius, r.color, r.line_color, r.z_index, r.score_str, r.score_int)::text order by r.z_index, r.score_str) as rings
      from public.target_face_spots s
      join public.target_face_rings r on r.spot_id = s.id
      group by s.target_face_id, s.id
    ) spot_rings
    group by target_face_id
    having count(distinct rings) > 1$$,
  '同じ的の全てのスポットは、同じリングの構成を持つ'
);

-- 参照中の的は削除できない。
select throws_ok(
  $$delete from public.target_faces where id = 'a1000000-0000-0000-0000-000000000001'$$,
  '23503',
  null,
  '参照中のtarget_faceは外部キー制約で削除できない'
);

select * from finish();

rollback;
