"""Windows smoke check using pgAdmin desktop's Python and registered server."""
import os
import sqlite3
from pathlib import Path
import psycopg

config = Path(os.environ['APPDATA']) / 'pgAdmin' / 'pgadmin4.db'
with sqlite3.connect(config.as_uri() + '?mode=ro', uri=True) as db:
    host, port, user, database = db.execute(
        "SELECT host,port,username,maintenance_db FROM server WHERE name='NEXA Local'"
    ).fetchone()
assert (host, int(port), user, database) == ('127.0.0.1', 5433, 'nexa', 'nexa')
password = next(line.split('=', 1)[1] for line in Path('.env').read_text().splitlines()
                if line.startswith('POSTGRES_PASSWORD='))
with psycopg.connect(host=host, port=port, user=user, dbname=database,
                     password=password, connect_timeout=5) as conn:
    print(conn.execute('SELECT current_database(), migration_name FROM _prisma_migrations').fetchall())
