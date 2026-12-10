from app.db.base import Base  # noqa: F401
from app.models import agri, identity, ml, security  # noqa: F401  (register all tables)
from app.models.agri import *  # noqa: F401,F403
from app.models.identity import *  # noqa: F401,F403
from app.models.ml import *  # noqa: F401,F403
from app.models.security import *  # noqa: F401,F403
