"""GridTrader: day-ahead prices for Great Britain and a simulated battery."""
import os

# This PC is shared: thread pools that busy-wait made LightGBM several times slower with four
# threads than with one, so everything here defaults to a single thread.
os.environ.setdefault("OMP_WAIT_POLICY", "PASSIVE")
os.environ.setdefault("POLARS_MAX_THREADS", "2")
