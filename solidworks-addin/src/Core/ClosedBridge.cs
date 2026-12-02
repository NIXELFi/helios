using System.Collections.Generic;
using System.Threading.Tasks;

namespace HeliosVault
{
    /// <summary>The pane is closed: nothing is asked of Helios, and nothing is waited for.</summary>
    internal sealed class ClosedBridge : IBridge
    {
        private static readonly Task<BridgeResult> Nothing = Task.FromResult(new BridgeResult { Error = "The pane is closed." });
        public Task<BridgeResult> Health() => Nothing;
        public Task<BridgeResult> Status(string path) => Nothing;
        public Task<BridgeResult> StatusBatch(IEnumerable<string> paths) => Nothing;
        public Task<BridgeResult> Local(IEnumerable<string> paths) => Nothing;
        public Task<BridgeResult> Versions(string path) => Nothing;
        public Task<BridgeResult> Files() => Nothing;
        public Task<BridgeResult> Browse(string dir) => Nothing;
        public Task<BridgeResult> Search(string text) => Nothing;
        public Task<BridgeResult> Mine() => Nothing;
        public Task<BridgeResult> Show(string path) => Nothing;
        public Task<BridgeResult> People() => Nothing;
        public Task<BridgeResult> Picture(string path, string sha, string size) => Nothing;
        public Task<BridgeResult> Home() => Nothing;
        public Task<BridgeResult> Recent() => Nothing;
        public Task<BridgeResult> Refs(string path) => Nothing;
        public Task<BridgeResult> Resolve(IEnumerable<string> paths) => Nothing;
        public Task<BridgeResult> VersionCopy(string path, long num) => Nothing;
        public Task<BridgeResult> SwDocs(IEnumerable<SwDocState> docs, int year = 0) => Nothing;
        public Task<BridgeResult> CheckOut(string path) => Nothing;
        public Task<BridgeResult> CheckIn(string path, string note) => Nothing;
        public Task<BridgeResult> CancelCheckOut(string path, bool discard, bool check = false) => Nothing;
        public Task<BridgeResult> GetLatest(string path) => Nothing;
        public Task<BridgeResult> Add(string path) => Nothing;
        public void Stop() { }
        public void Start() { }
    }
}
