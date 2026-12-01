using System;
using System.Threading.Tasks;

namespace HeliosVault
{
    /// <summary>Whether SolidWorks has nothing to do, from what it says about that.</summary>
    internal sealed class IdleGate
    {
        private readonly Func<DateTime> _now;
        private TaskCompletionSource<bool> _next = New();
        private DateTime _at = DateTime.MinValue;
        private int _waits;

        public IdleGate(Func<DateTime> now = null) { _now = now ?? (() => DateTime.UtcNow); }

        private static TaskCompletionSource<bool> New() => new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);

        /// <summary>SolidWorks has nothing to do. Very often: nothing is done here.</summary>
        public void Idled()
        {
            _at = _now();
            if (_waits == 0) return;
            _waits = 0;
            var was = _next;
            _next = New();
            was.TrySetResult(true);
        }

        public Task Next()
        {
            if (_now() - _at > TimeSpan.FromMinutes(2)) return Task.CompletedTask;
            _waits++;
            return _next.Task;
        }
    }
}
