-- フィールド的の点数帯の半径を、競技規則(World Archery Book 2 の 8.2.1.2)の直径に合わせる。
-- 帯は等幅ではなく、半径の的のサイズ(直径)に対する比は、6点 0.05、5点 0.1、4点 0.2、3点 0.3、2点 0.4、1点 0.5 である。
-- 点数帯の構成・色・点数は変えないため、記録した点数は変わらない。
begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

UPDATE public.target_face_rings AS r
SET radius = f.size * CASE r.score_int
        WHEN 6 THEN 0.05
        WHEN 5 THEN 0.1
        WHEN 4 THEN 0.2
        WHEN 3 THEN 0.3
        WHEN 2 THEN 0.4
        WHEN 1 THEN 0.5
    END
FROM public.target_face_spots AS s
    JOIN public.target_faces AS f ON f.id = s.target_face_id
WHERE r.spot_id = s.id AND f.format = 'field';

commit;
