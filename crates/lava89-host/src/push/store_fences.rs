use super::*;

impl Store {
    pub fn authorize(&self, id: &str, time: u64, now: u64) -> Result<(), Error> {
        let mut conn = self.connection()?;
        let tx = conn.transaction()?;
        tx.execute("DELETE FROM requests WHERE expires < ?1", [now])?;
        let count: usize = tx.query_row("SELECT COUNT(*) FROM requests", [], |row| row.get(0))?;
        if count >= MAX_REQUESTS {
            return Err(Error::Busy);
        }
        if tx.execute(
            "INSERT OR IGNORE INTO requests VALUES (?1,?2)",
            params![id, time + 60],
        )? == 0
        {
            return Err(Error::Replay);
        }
        Ok(tx.commit()?)
    }

    pub fn test(&self, account: &str, target: &str, now: u64) -> Result<(Device, Language), Error> {
        let mut conn = self.connection()?;
        let tx = conn.transaction()?;
        let sql = format!("SELECT {DEVICE_COLUMNS} FROM devices WHERE account=?1 AND endpoint=?2");
        let (device, language) = tx
            .query_row(&sql, params![account, target], |row| {
                Ok((device(row)?, language(row)?))
            })
            .optional()?
            .ok_or(Error::Missing)?;
        if tx.execute(
            "UPDATE devices SET tested=?1 WHERE id=?2 AND (tested IS NULL OR tested+30<=?1)",
            params![now, device.id],
        )? == 0
        {
            return Err(Error::Busy);
        }
        tx.commit()?;
        Ok((device, language))
    }

    pub fn seen_first(&self, id: i64, event: &str, now: u64) -> Result<bool, Error> {
        let mut conn = self.connection()?;
        let tx = conn.transaction()?;
        tx.execute(
            "DELETE FROM seen WHERE device=?1 AND arrived<?2",
            params![id, now.saturating_sub(SEEN_SECONDS)],
        )?;
        let first = tx.execute(
            "INSERT OR IGNORE INTO seen SELECT id,?2,?3 FROM devices WHERE id=?1",
            params![id, event, now],
        )? > 0;
        if first {
            tx.execute(
                "DELETE FROM seen WHERE rowid IN (
                    SELECT rowid FROM seen WHERE device=?1 ORDER BY arrived DESC,rowid DESC LIMIT -1 OFFSET ?2
                 )", params![id, MAX_SEEN_PER_DEVICE],
            )?;
        }
        tx.commit()?;
        Ok(first)
    }
}
