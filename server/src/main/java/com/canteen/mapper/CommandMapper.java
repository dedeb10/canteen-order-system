package com.canteen.mapper;

import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

@Mapper
public interface CommandMapper {
    record Key(long actorId, String operation, String requestKey) {}
    record Receipt(byte[] requestHash, String responseJson) {}

    @Insert("""
            INSERT INTO command_record(actor_id, operation, request_key, request_hash, created_at)
            VALUES(#{key.actorId}, #{key.operation}, #{key.requestKey}, #{hash}, CURRENT_TIMESTAMP(3))
            ON DUPLICATE KEY UPDATE request_hash = command_record.request_hash
            """)
    void claim(Key key, byte[] hash);

    @Select("""
            SELECT request_hash, response_json FROM command_record
            WHERE actor_id = #{actorId} AND operation = #{operation} AND request_key = #{requestKey}
            FOR UPDATE
            """)
    Receipt lock(Key key);

    @Update("""
            UPDATE command_record SET result_id = #{id}, response_json = #{json}
            WHERE actor_id = #{key.actorId} AND operation = #{key.operation} AND request_key = #{key.requestKey}
              AND response_json IS NULL AND result_id IS NULL
            """)
    int complete(Key key, long id, String json);
}
