using System;
using System.Threading.Tasks;

namespace HeliosVault
{
    /// <summary>Whether SolidWorks has nothing to do, from what it says about that.</summary>
    internal sealed class IdleGate
    {
        private TaskCompletionSource<bool> _next = New();
        private readonly Func<DateTime> _now;
        private DateTime _at;
        private bool _ever;
        private int _waits;

        public IdleGate(Func<DateTime> now = null) { _now = now ?? (() => DateTime.UtcNow); }

        private static TaskCompletionSource<bool> New() => new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);

        /// <summary>SolidWorks has nothing to do. Very often: nothing is done here.</summary>
        public void Idled()
        {
            _ever = true;
            _at = _now();
            if (_waits == 0) return;
            _waits = 0;
            var was = _next;
            _next = New();
            was.TrySetResult(true);
        }

        /// <summary>It rested just now. For what must begin at once and cannot wait for the next time.</summary>
        public bool Lately => !_ever || _now() - _at < TimeSpan.FromSeconds(1.5);

        public Task Next()
        {
            // One that never says so leaves nothing to go by. One that does, and does not now, is
            // at something, however long that takes: a large assembly loads for many minutes.
            if (!_ever) return Task.CompletedTask;
            _waits++;
            return _next.Task;
        }
    }
}
