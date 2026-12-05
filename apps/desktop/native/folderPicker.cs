using System;
using System.IO;
using System.Text;
using System.Windows.Forms;

internal static class folderPicker
{
    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            Application.EnableVisualStyles();
            // ACT: 起始目录必须已存在，否则旧版 FolderBrowserDialog 会停在空的"我的电脑"。
            string initial = args.Length > 0 && Directory.Exists(args[0])
                ? args[0]
                : Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            string selected = "";
            using (var owner = new Form())
            using (var dialog = new FolderBrowserDialog())
            {
                owner.ShowInTaskbar = false;
                owner.TopMost = true;
                owner.Opacity = 0;
                owner.StartPosition = FormStartPosition.CenterScreen;
                owner.Size = new System.Drawing.Size(1, 1);
                owner.Show();
                owner.Activate();
                dialog.Description = "选择项目文件夹";
                dialog.ShowNewFolderButton = true;
                // ACT: 默认根是"桌面"，会限制到其他磁盘；从"我的电脑"开始才能浏览任意位置。
                dialog.RootFolder = Environment.SpecialFolder.MyComputer;
                dialog.SelectedPath = initial;
                if (dialog.ShowDialog(owner) == DialogResult.OK) selected = dialog.SelectedPath;
                // Shell 扩展可能向 stdout 写日志；用独立的 ASCII 记录传递路径，空记录表示取消。
                using (var output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)))
                    output.Write("\ntoonflowSelectFolder:" + Convert.ToBase64String(Encoding.UTF8.GetBytes(selected)) + "\n");
            }
            return 0;
        }
        catch (Exception error)
        {
            // 对话框异常时只写 stderr；调用方按选择失败处理，不返回伪造路径。
            using (var output = new StreamWriter(Console.OpenStandardError(), new UTF8Encoding(false)))
                output.Write(error.Message);
            return 1;
        }
    }
}
